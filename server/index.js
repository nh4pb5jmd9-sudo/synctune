import express from 'express';
import http from 'http';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import YouTube from 'youtube-sr';

const PORT = process.env.PORT || 3001;
const MAX_USERS = 2;
const app = express();
app.use(cors());
app.use(express.json());
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' } });

// ---------- Stato stanze (in memoria, sempre attive finché il server gira) ----------
const rooms = new Map();
const now = () => Date.now();
// Posizione corrente calcolata dal server: base + tempo trascorso * velocità
const pos = (r) => (r.pb.playing ? r.pb.position + ((now() - r.pb.at) / 1000) * r.pb.rate : r.pb.position);

function publicState(r) {
  const seen = new Map();
  for (const m of r.members.values()) seen.set(m.clientId, m);
  return {
    id: r.id,
    hostId: r.hostId,
    shared: r.shared,
    members: [...seen.values()],
    queue: r.queue,
    index: r.index,
    pb: { playing: r.pb.playing, rate: r.pb.rate, position: pos(r), serverNow: now() },
  };
}
const broadcast = (r) => io.to(r.id).emit('state', publicState(r));

function go(r, i) {
  if (i < 0 || i >= r.queue.length) {
    r.pb = { playing: false, position: 0, at: now(), rate: r.pb.rate };
    return;
  }
  r.index = i;
  r.pb = { playing: true, position: 0, at: now(), rate: r.pb.rate };
}

// ---------- REST ----------
app.post('/api/rooms', (req, res) => {
  const id = crypto.randomUUID().slice(0, 8);
  rooms.set(id, {
    id,
    hostId: req.body.clientId,
    shared: false,
    members: new Map(),
    queue: [],
    index: -1,
    pb: { playing: false, position: 0, at: now(), rate: 1 },
  });
  res.json({ id });
});

app.get('/api/search', async (req, res) => {
  try {
    const q = String(req.query.q || '').trim();
    if (!q) return res.json([]);
    const list = await YouTube.search(q, { limit: 8, type: 'video' });
    res.json(
      list.map((v) => ({
        videoId: v.id,
        title: v.title,
        channel: v.channel?.name || '',
        thumb: v.thumbnail?.url || `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
        duration: Math.round((v.duration || 0) / 1000),
      }))
    );
  } catch (e) {
    res.status(500).json({ error: 'Ricerca non disponibile' });
  }
});

// ---------- Socket.io ----------
io.on('connection', (s) => {
  const ctx = () => rooms.get(s.data.roomId);
  const me = (r) => r?.members.get(s.id);
  const can = (r) => r && (r.hostId === s.data.clientId || r.shared);

  // Ping per calcolare l'offset orologio client/server
  s.on('clock', (cb) => typeof cb === 'function' && cb(Date.now()));

  s.on('join', ({ roomId, clientId, name }, cb) => {
    const r = rooms.get(roomId);
    if (!r) return cb?.({ error: 'Stanza non trovata' });
    const ids = new Set([...r.members.values()].map((m) => m.clientId));
    if (!ids.has(clientId) && ids.size >= MAX_USERS) return cb?.({ error: 'Stanza piena (max 2 persone)' });
    s.data = { roomId, clientId };
    s.join(roomId);
    r.members.set(s.id, { clientId, name: String(name || 'Ospite').slice(0, 24) });
    cb?.({ ok: true });
    broadcast(r);
  });

  s.on('act', (a) => {
    const r = ctx();
    if (!can(r)) return;
    const p = pos(r);
    const pb = r.pb;
    switch (a.type) {
      case 'play': if (r.index >= 0) r.pb = { ...pb, playing: true, position: p, at: now() }; break;
      case 'pause': r.pb = { ...pb, playing: false, position: p, at: now() }; break;
      case 'seek': r.pb = { ...pb, position: Math.max(0, Number(a.t) || 0), at: now() }; break;
      case 'rate': r.pb = { ...pb, position: p, at: now(), rate: Math.min(2, Math.max(0.25, Number(a.rate) || 1)) }; break;
      case 'next': go(r, r.index + 1); break;
      case 'prev': go(r, p > 3 ? r.index : r.index - 1 < 0 ? 0 : r.index - 1); break;
      case 'select': go(r, a.index); break;
      case 'remove': {
        const i = r.queue.findIndex((t) => t.qid === a.qid);
        if (i < 0) break;
        r.queue.splice(i, 1);
        if (i < r.index) r.index--;
        else if (i === r.index) { r.index = Math.min(i, r.queue.length - 1); go(r, r.index); }
        break;
      }
    }
    broadcast(r);
  });

  s.on('add', (t) => {
    const r = ctx();
    if (!can(r) || !t?.videoId) return;
    r.queue.push({
      qid: crypto.randomUUID().slice(0, 8),
      videoId: String(t.videoId),
      title: String(t.title || '').slice(0, 200),
      thumb: t.thumb,
      duration: Number(t.duration) || 0,
      by: me(r)?.name || 'Ospite',
    });
    if (r.index === -1) go(r, 0);
    broadcast(r);
  });

  // Fine brano: il client segnala, il server avanza solo se il qid coincide (evita doppio skip)
  s.on('ended', (qid) => {
    const r = ctx();
    if (!can(r) || r.queue[r.index]?.qid !== qid) return;
    go(r, r.index + 1);
    broadcast(r);
  });

  // Permessi (solo Host)
  s.on('toggleShared', () => {
    const r = ctx();
    if (!r || r.hostId !== s.data.clientId) return;
    r.shared = !r.shared;
    broadcast(r);
  });
  s.on('transferHost', (targetId) => {
    const r = ctx();
    if (!r || r.hostId !== s.data.clientId) return;
    if (![...r.members.values()].some((m) => m.clientId === targetId)) return;
    r.hostId = targetId;
    r.shared = false;
    broadcast(r);
  });

  s.on('chat', (text) => {
    const r = ctx();
    if (!r || !text) return;
    io.to(r.id).emit('chat', { name: me(r)?.name, text: String(text).slice(0, 300), t: now() });
  });
  s.on('react', (e) => ctx() && io.to(s.data.roomId).emit('react', String(e).slice(0, 4)));

  s.on('disconnect', () => {
    const r = ctx();
    if (!r) return;
    r.members.delete(s.id);
    broadcast(r);
  });
});

// Serve il frontend compilato (npm run build) in produzione
const dist = path.join(path.dirname(fileURLToPath(import.meta.url)), '../client/dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get('*', (_, res) => res.sendFile(path.join(dist, 'index.html')));
}

server.listen(PORT, () => console.log(`SyncTune server su http://localhost:${PORT}`));
