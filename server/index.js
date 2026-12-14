import express from 'express';
import http from 'http';
import cors from 'cors';
import path from 'path';
import fs from 'fs';
import crypto from 'crypto';
import { fileURLToPath } from 'url';
import { Server } from 'socket.io';
import * as yt from 'youtube-sr';
const YouTube = yt.YouTube ?? yt.default?.YouTube ?? yt.default;

const PORT = process.env.PORT || 3001;
const MAX_USERS = 5;
const app = express();
app.use(cors());
app.use(express.json());
const server = http.createServer(app);
// Heartbeat più frequente: i proxy di hosting chiudono le connessioni inattive e così ce ne accorgiamo subito
const io = new Server(server, { cors: { origin: '*' }, pingInterval: 10000, pingTimeout: 10000 });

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
    autoplay: r.autoplay,
    max: MAX_USERS,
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
  r.pb = { playing: true, position: r.queue[i].start || 0, at: now(), rate: r.pb.rate };
}

// ---------- REST ----------
app.get('/health', (_, res) => res.send('ok')); // per tenere sveglio il server con un monitor esterno
app.post('/api/rooms', (req, res) => {
  const id = crypto.randomUUID().slice(0, 8);
  rooms.set(id, {
    id,
    hostId: req.body.clientId,
    shared: false,
    autoplay: true,
    suggesting: false,
    members: new Map(),
    queue: [],
    index: -1,
    pb: { playing: false, position: 0, at: now(), rate: 1 },
  });
  res.json({ id });
});

const isoToSec = (d = '') => {
  const m = d.match(/PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
};

// Metodo 1 (consigliato): API ufficiale YouTube Data v3, serve YOUTUBE_API_KEY
async function apiSearch(q) {
  const key = process.env.YOUTUBE_API_KEY;
  const base = 'https://www.googleapis.com/youtube/v3';
  const s = await (await fetch(`${base}/search?part=snippet&type=video&videoEmbeddable=true&maxResults=8&q=${encodeURIComponent(q)}&key=${key}`)).json();
  if (s.error) throw new Error(s.error.message);
  const ids = (s.items || []).map((i) => i.id.videoId).join(',');
  if (!ids) return [];
  const d = await (await fetch(`${base}/videos?part=snippet,contentDetails&id=${ids}&key=${key}`)).json();
  if (d.error) throw new Error(d.error.message);
  return d.items.map((v) => ({
    videoId: v.id,
    title: v.snippet.title,
    channel: v.snippet.channelTitle,
    thumb: v.snippet.thumbnails?.medium?.url || `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
    duration: isoToSec(v.contentDetails.duration),
    tags: (v.snippet.tags || []).slice(0, 10),
  }));
}

// Metodo 2 (senza chiave): scraping, può essere bloccato dai server in hosting
async function scrapeSearch(q) {
  const list = await YouTube.search(q, { limit: 8, type: 'video' });
  return list.map((v) => ({
    videoId: v.id,
    title: v.title,
    channel: v.channel?.name || '',
    thumb: v.thumbnail?.url || `https://i.ytimg.com/vi/${v.id}/mqdefault.jpg`,
    duration: Math.round((v.duration || 0) / 1000),
    tags: [],
  }));
}

app.get('/api/search', async (req, res) => {
  const q = String(req.query.q || '').trim();
  if (!q) return res.json([]);
  const hasKey = !!process.env.YOUTUBE_API_KEY;
  let apiErr = '';
  if (hasKey) {
    try { return res.json(await apiSearch(q)); } catch (e) { apiErr = e.message; console.error('Ricerca API:', e.message); }
  }
  try { return res.json(await scrapeSearch(q)); } catch (e) { console.error('Ricerca scraping:', e.message); }
  res.status(502).json({
    error: hasKey ? `Ricerca non disponibile (${apiErr})` : 'Ricerca non disponibile: manca la chiave YouTube (YOUTUBE_API_KEY)',
  });
});

// ---------- Brano suggerito (cerca altri brani dello stesso artista, mai già in coda) ----------
const withTimeout = (p, ms) => Promise.race([p, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), ms))]);
async function searchAny(q) {
  if (process.env.YOUTUBE_API_KEY) {
    try { return await apiSearch(q); } catch (e) { console.error('API:', e.message); }
  }
  return scrapeSearch(q);
}
const guessArtist = (t) => {
  const parts = t.title.split(/\s[-–—]\s/);
  if (parts.length > 1) return parts[0].trim();
  return (t.channel || '').replace(/VEVO$/i, '').replace(/\s*-\s*Topic$/i, '').trim() || t.title;
};
async function suggest(r) {
  const cur = r.queue[r.index];
  if (!cur) return null;
  const used = new Set(r.queue.map((t) => t.videoId));
  const artist = guessArtist(cur);
  for (const q of [`${artist} songs`, `${artist} best songs`, cur.title]) {
    let list = [];
    try { list = await withTimeout(searchAny(q), 6000); } catch { continue; }
    const v = list.find((x) => !used.has(x.videoId) && (!x.duration || (x.duration >= 60 && x.duration <= 600)));
    if (v) {
      return {
        qid: crypto.randomUUID().slice(0, 8), videoId: v.videoId, title: v.title, thumb: v.thumb,
        channel: v.channel, duration: v.duration || 0, tags: v.tags || [], by: 'Suggerito', start: 0,
      };
    }
  }
  return null;
}

// ---------- Incolla un link: nessuna chiave API necessaria ----------
const ytId = (u) => {
  try {
    const x = new URL(u);
    if (x.hostname === 'youtu.be') return x.pathname.slice(1, 12);
    if (/(^|\.)youtube\.com$/.test(x.hostname)) {
      if (x.pathname === '/watch') return x.searchParams.get('v');
      const m = x.pathname.match(/^\/(shorts|embed|live)\/([\w-]{11})/);
      if (m) return m[2];
    }
  } catch {}
  return null;
};
// "83", "83s" oppure "1m23s" -> secondi
const toSec = (t = '') => {
  if (/^\d+$/.test(t)) return +t;
  const m = t.match(/^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s)?$/);
  return m ? (+m[1] || 0) * 3600 + (+m[2] || 0) * 60 + (+m[3] || 0) : 0;
};

app.get('/api/resolve', async (req, res) => {
  const url = String(req.query.url || '').trim();
  let x;
  try { x = new URL(url); } catch { return res.status(400).json({ error: 'Link non valido' }); }
  const id = ytId(url);
  if (id) {
    try {
      const o = await (await fetch('https://www.youtube.com/oembed?format=json&url=' + encodeURIComponent('https://www.youtube.com/watch?v=' + id))).json();
      return res.json({
        track: {
          videoId: id,
          title: o.title,
          channel: o.author_name || '',
          thumb: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
          duration: 0,
          tags: [],
          start: toSec(x.searchParams.get('t') || x.searchParams.get('start') || ''),
        },
      });
    } catch {
      return res.status(404).json({ error: 'Video non trovato o non riproducibile qui' });
    }
  }
  // Spotify e Apple Music non si possono riprodurre senza account: ricaviamo solo il titolo per cercarlo su YouTube
  if (/(^|\.)spotify\.com$/.test(x.hostname)) {
    try {
      const o = await (await fetch('https://open.spotify.com/oembed?url=' + encodeURIComponent(url))).json();
      if (o.title) return res.json({ suggest: o.title, platform: 'Spotify' });
    } catch {}
  }
  if (/(^|\.)music\.apple\.com$/.test(x.hostname)) {
    const seg = x.pathname.split('/').filter(Boolean);
    const i = Math.max(seg.indexOf('song'), seg.indexOf('album'));
    if (i >= 0 && seg[i + 1]) return res.json({ suggest: decodeURIComponent(seg[i + 1]).replace(/-/g, ' '), platform: 'Apple Music' });
  }
  res.status(422).json({ error: 'Link non supportato: incolla un link di YouTube.' });
});

// ---------- Socket.io ----------
io.on('connection', (s) => {
  const ctx = () => rooms.get(s.data.roomId);
  const me = (r) => r?.members.get(s.id);
  const can = (r) => r && (r.hostId === s.data.clientId || r.shared);

  // Ping per calcolare l'offset orologio client/server
  s.on('clock', (cb) => typeof cb === 'function' && cb(Date.now()));

  // Il client chiede lo stato attuale (dopo una riconnessione o ogni 10 secondi): recupera eventuali messaggi persi
  s.on('sync', () => { const r = ctx(); if (r) s.emit('state', publicState(r)); });

  s.on('join', ({ roomId, clientId, name }, cb) => {
    const r = rooms.get(roomId);
    if (!r) return cb?.({ error: 'Stanza non trovata' });
    const ids = new Set([...r.members.values()].map((m) => m.clientId));
    if (!ids.has(clientId) && ids.size >= MAX_USERS) return cb?.({ error: `Stanza piena (max ${MAX_USERS} persone)` });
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
      channel: String(t.channel || '').slice(0, 80),
      tags: Array.isArray(t.tags) ? t.tags.slice(0, 10).map(String) : [],
      duration: Number(t.duration) || 0,
      start: Math.max(0, Number(t.start) || 0),
      by: me(r)?.name || 'Ospite',
    });
    if (r.index === -1) go(r, 0);
    broadcast(r);
  });

  // Fine brano: il client segnala, il server avanza solo se il qid coincide (evita doppio skip)
  // Può segnalarlo chiunque sia in stanza: è un fatto, non un comando (utile se il telefono dell'Host è in background)
  s.on('ended', async (qid) => {
    const r = ctx();
    if (!r || r.suggesting || r.queue[r.index]?.qid !== qid) return;
    if (r.index + 1 < r.queue.length) { go(r, r.index + 1); return broadcast(r); }
    if (r.autoplay) {
      r.suggesting = true;
      try {
        const t = await suggest(r);
        if (t && r.queue[r.index]?.qid === qid) { r.queue.push(t); go(r, r.queue.length - 1); return broadcast(r); }
      } catch (e) { console.error('Suggerimento:', e.message); }
      finally { r.suggesting = false; }
    }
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
  s.on('toggleAutoplay', () => {
    const r = ctx();
    if (!r || r.hostId !== s.data.clientId) return;
    r.autoplay = !r.autoplay;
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
