import { useEffect, useRef, useState } from 'react';
import { Play, Pause, SkipBack, SkipForward, Copy, Check, Search, Send, Crown, Plus, Trash2, Users, Bookmark, History as HistoryIcon } from 'lucide-react';
import { socket, clientId, getName, setName, hasName, addHistory } from './lib';
import { usePlaylists, PlaylistPanel } from './Playlists';
import Player from './Player';

const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const EMOJI = ['❤️', '🔥', '😂', '👏', '🎶'];

function RoomInner({ roomId, name }) {
  const pl = usePlaylists(name);
  const [plNote, setPlNote] = useState('');
  const [room, setRoom] = useState(null);
  const [err, setErr] = useState('');
  const [rtt, setRtt] = useState(null);
  const [chat, setChat] = useState([]);
  const [floats, setFloats] = useState([]);
  const [copied, setCopied] = useState(false);
  const [q, setQ] = useState('');
  const [results, setResults] = useState([]);
  const [searching, setSearching] = useState(false);
  const [searchErr, setSearchErr] = useState('');
  const [note, setNote] = useState('');
  const [online, setOnline] = useState(false);
  const [liveDur, setLiveDur] = useState(0);
  const roomRef = useRef(null);
  const listen = useRef({ qid: null, secs: 0, logged: false });
  const [msg, setMsg] = useState('');
  const [, tick] = useState(0);
  const offset = useRef(0);
  roomRef.current = room;
  const serverNow = () => Date.now() + offset.current;

  useEffect(() => {
    // Offset orologio: si tiene la misura con RTT minimo (stima NTP semplificata)
    const calibrate = async () => {
      let best;
      for (let i = 0; i < 5 && socket.connected; i++) {
        const t0 = Date.now();
        const s = await socket.timeout(3000).emitWithAck('clock').catch(() => null);
        const t1 = Date.now();
        if (s == null) continue;
        if (!best || t1 - t0 < best.rtt) best = { rtt: t1 - t0, off: s - (t0 + t1) / 2 };
      }
      if (best) { offset.current = best.off; setRtt(best.rtt); }
    };
    // Si entra subito in stanza; la calibrazione dell'orologio avviene dopo, senza bloccare nulla
    const onConnect = () => {
      setOnline(true);
      socket.emit('join', { roomId, clientId, name: getName() }, (r) => r?.error && setErr(r.error));
      calibrate();
    };
    const pull = () => (socket.connected ? socket.emit('sync') : socket.connect());
    const vis = () => document.visibilityState === 'visible' && pull();
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('online', pull);
    const p = setInterval(pull, 10000);
    socket.on('disconnect', () => setOnline(false));
    const onReact = (e) => {
      const id = Math.random();
      setFloats((f) => [...f, { id, e, left: 5 + Math.random() * 85 }]);
      setTimeout(() => setFloats((f) => f.filter((x) => x.id !== id)), 2500);
    };
    socket.on('connect', onConnect);
    socket.on('state', setRoom);
    socket.on('chat', (m) => setChat((c) => [...c.slice(-49), m]));
    socket.on('react', onReact);
    socket.connect();
    const t = setInterval(() => tick((n) => n + 1), 500);
    const c = setInterval(() => socket.connected && calibrate(), 30000);
    return () => {
      socket.off(); socket.disconnect(); clearInterval(t); clearInterval(c); clearInterval(p);
      document.removeEventListener('visibilitychange', vis); window.removeEventListener('online', pull);
    };
  }, [roomId]);

  // Un brano entra in cronologia dopo 30 secondi di ascolto
  useEffect(() => {
    const iv = setInterval(() => {
      const r = roomRef.current;
      const t = r?.queue[r.index];
      if (!t || !r.pb.playing) return;
      const l = listen.current;
      if (l.qid !== t.qid) { listen.current = { qid: t.qid, secs: 0, logged: false }; return; }
      l.secs++;
      if (!l.logged && l.secs >= 30) { l.logged = true; addHistory(t); }
    }, 1000);
    return () => clearInterval(iv);
  }, []);

  const playing = !!room?.pb.playing;
  useEffect(() => {
    if (!playing || !navigator.wakeLock) return;
    let lock;
    const req = () => navigator.wakeLock.request('screen').then((l) => (lock = l)).catch(() => {});
    req();
    const vis = () => document.visibilityState === 'visible' && req();
    document.addEventListener('visibilitychange', vis);
    return () => { document.removeEventListener('visibilitychange', vis); lock?.release(); };
  }, [playing]);

  if (err) return <Center>{err} <a href="/" className="text-emerald-400 underline ml-2">Home</a></Center>;
  if (!room) return <Center>Connessione alla stanza…</Center>;

  const isHost = room.hostId === clientId;
  const canControl = isHost || room.shared;
  const track = room.queue[room.index];
  const others = room.members.filter((m) => m.clientId !== clientId);
  const dur = track?.duration || liveDur;
  const cur = Math.min(dur || Infinity, Math.max(0, room.pb.position + (room.pb.playing ? ((serverNow() - room.pb.serverNow) / 1000) * room.pb.rate : 0)));
  const act = (a) => canControl && socket.emit('act', a);

  const save = (t) => {
    if (!pl.active) { setPlNote('Crea prima una playlist qui sotto'); }
    else { const r = pl.addTrack(t); setPlNote(r === 'dup' ? 'Già nella playlist' : `Salvato in "${pl.active.name}"`); }
    setTimeout(() => setPlNote(''), 2500);
  };
  const runSearch = async (query) => {
    const r = await fetch('/api/search?q=' + encodeURIComponent(query));
    const j = await r.json();
    if (!r.ok) throw new Error(j.error || 'Ricerca non disponibile');
    setResults(j);
    if (!j.length) setSearchErr('Nessun risultato');
  };
  const doSearch = async (e) => {
    e.preventDefault();
    const text = q.trim();
    if (!text) return;
    setSearching(true); setSearchErr(''); setNote('');
    try {
      if (/^https?:\/\//i.test(text)) {
        const r = await fetch('/api/resolve?url=' + encodeURIComponent(text));
        const j = await r.json();
        if (!r.ok) throw new Error(j.error || 'Link non valido');
        if (j.track) { socket.emit('add', j.track); setQ(''); setResults([]); setNote('Aggiunto: ' + j.track.title); return; }
        setQ(j.suggest);
        await runSearch(j.suggest);
        setNote(`Link ${j.platform}: da lì non si può riprodurre, ecco i risultati su YouTube per "${j.suggest}"`);
      } else await runSearch(text);
    } catch (err) {
      setResults([]); setSearchErr(err.message);
    } finally { setSearching(false); }
  };
  const copy = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: 'SyncTune', text: 'Ascoltiamo musica insieme!', url: location.href }); return; } catch { return; }
    }
    await navigator.clipboard.writeText(location.href);
    setCopied(true); setTimeout(() => setCopied(false), 1500);
  };
  const send = (e) => { e.preventDefault(); if (msg.trim()) socket.emit('chat', msg); setMsg(''); };

  return (
    <div className="min-h-dvh p-3 sm:p-4 lg:p-6 pb-[max(0.75rem,env(safe-area-inset-bottom))] grid gap-4 lg:grid-cols-[1fr_380px] max-w-7xl mx-auto">
      {/* Colonna principale */}
      <section className="space-y-4 relative">
        <header className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-sm">
            <span className={`w-2.5 h-2.5 rounded-full ${!online ? 'bg-red-500 animate-pulse' : others.length ? 'bg-emerald-400 animate-pulse' : 'bg-yellow-500'}`} />
            {!online ? 'Connessione persa, riconnessione…' : others.length ? `In ascolto con ${others.map((o) => o.name).join(', ')}` : 'In attesa che qualcuno si unisca…'}
            {rtt != null && <span className="text-neutral-500">· ping {rtt} ms</span>}
          </div>
          <div className="flex gap-2"><a href="/history" className="flex items-center gap-2 rounded-full bg-neutral-800 hover:bg-neutral-700 px-4 py-2 text-sm"><HistoryIcon className="w-4 h-4" /> Cronologia</a><button onClick={copy} className="flex items-center gap-2 rounded-full bg-neutral-800 hover:bg-neutral-700 px-4 py-2 text-sm">
            {copied ? <Check className="w-4 h-4 text-emerald-400" /> : <Copy className="w-4 h-4" />} Invita
          </button></div>
        </header>

        <Player
          track={track}
          pb={room.pb}
          serverNow={serverNow}
          onDuration={setLiveDur}
          onEnded={(qid) => canControl && socket.emit('ended', qid)}
        />

        <div className="pointer-events-none absolute inset-x-0 bottom-24 h-0">
          {floats.map((f) => (
            <span key={f.id} className="float-emoji absolute text-4xl" style={{ left: `${f.left}%` }}>{f.e}</span>
          ))}
        </div>

        <div className="rounded-xl bg-neutral-900 p-4 space-y-3">
          <div className="text-center">
            <div className="text-xs uppercase tracking-widest text-emerald-400">{track ? 'In riproduzione' : 'Coda vuota'}</div>
            <div className="mt-1 text-xl font-bold leading-tight">{track?.title || 'Aggiungi un brano alla coda'}</div>
            {track && <div className="mt-1 text-xs text-neutral-500">aggiunto da {track.by}</div>}
          </div>
          <div className="flex items-center gap-3 text-xs text-neutral-400">
            <span className="w-10 text-right">{fmt(cur)}</span>
            <input
              type="range" min={0} max={dur || 1} step={1} value={cur}
              disabled={!canControl || !track}
              onChange={(e) => act({ type: 'seek', t: Number(e.target.value) })}
              className="flex-1 accent-emerald-500 disabled:opacity-60"
            />
            <span className="w-10">{fmt(dur)}</span>
          </div>
          <div className="flex items-center justify-center gap-4">
            <button disabled={!canControl} onClick={() => act({ type: 'prev' })} className="p-3 disabled:opacity-30"><SkipBack /></button>
            <button
              disabled={!canControl || !track}
              onClick={() => act({ type: room.pb.playing ? 'pause' : 'play' })}
              className="w-14 h-14 rounded-full bg-white text-black grid place-items-center disabled:opacity-30"
            >
              {room.pb.playing ? <Pause /> : <Play />}
            </button>
            <button disabled={!canControl} onClick={() => act({ type: 'next' })} className="p-3 disabled:opacity-30"><SkipForward /></button>
            <select
              disabled={!canControl} value={room.pb.rate}
              onChange={(e) => act({ type: 'rate', rate: Number(e.target.value) })}
              className="bg-neutral-800 rounded px-2 py-1 text-sm disabled:opacity-30"
            >
              {[0.75, 1, 1.25, 1.5, 2].map((r) => <option key={r} value={r}>{r}x</option>)}
            </select>
          </div>
          {!canControl && <p className="text-center text-xs text-neutral-500">Solo l'Host controlla la riproduzione.</p>}
          <div className="flex justify-center gap-2">
            {EMOJI.map((e) => (
              <button key={e} onClick={() => socket.emit('react', e)} className="text-2xl p-1 active:scale-125 transition">{e}</button>
            ))}
          </div>
        </div>
      </section>

      {/* Colonna laterale */}
      <aside className="space-y-4">
        {/* Pannello permessi */}
        <div className="rounded-xl bg-neutral-900 p-4 space-y-3">
          <div className="flex items-center gap-2 font-semibold">
            <Crown className="w-4 h-4 text-yellow-400" /> {isHost ? 'Sei l\'Host' : 'Sei l\'Ospite'}
            <span className="ml-auto flex items-center gap-1 text-xs text-neutral-400"><Users className="w-3 h-3" />{room.members.length}/{room.max || 5}</span>
          </div>
          {isHost ? (
            <>
              <label className="flex items-center justify-between text-sm">
                Modalità DJ condiviso
                <input type="checkbox" checked={room.shared} onChange={() => socket.emit('toggleShared')} className="w-5 h-5 accent-emerald-500" />
              </label>
              {others.map((o) => (
                <button
                  key={o.clientId}
                  onClick={() => confirm(`Cedere il ruolo di Host a ${o.name}?`) && socket.emit('transferHost', o.clientId)}
                  className="w-full rounded-lg bg-neutral-800 hover:bg-neutral-700 py-2 text-sm"
                >
                  Cedi ruolo Host a {o.name}
                </button>
              ))}
            </>
          ) : (
            <p className="text-sm text-neutral-400">{room.shared ? 'DJ condiviso attivo: puoi controllare la musica.' : 'Puoi solo ascoltare.'}</p>
          )}
        </div>

        {/* Ricerca */}
        {canControl && (
          <div className="rounded-xl bg-neutral-900 p-4 space-y-3">
            <form onSubmit={doSearch} className="flex gap-2">
              <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cerca o incolla un link…" className="flex-1 rounded-full bg-neutral-800 px-4 py-2 text-sm outline-none" />
              <button className="rounded-full bg-emerald-500 text-black p-2"><Search className="w-4 h-4" /></button>
            </form>
            {searching && <p className="text-sm text-neutral-400">Cerco…</p>}
            {note && <p className="text-sm text-neutral-400">{note}</p>}
            {searchErr && <p className="text-sm text-red-400">{searchErr}</p>}
            <div className="max-h-56 overflow-y-auto space-y-2">
              {results.map((r) => (
                <div key={r.videoId} className="flex items-center gap-1 rounded-lg p-1 hover:bg-neutral-800">
                  <button onClick={() => socket.emit('add', r)} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                    <img src={r.thumb} className="w-16 h-10 rounded object-cover" />
                    <span className="flex-1 text-sm line-clamp-2">{r.title}</span>
                    <Plus className="w-4 h-4 shrink-0" />
                  </button>
                  <button onClick={() => save(r)} title="Salva nella playlist" className="p-2 text-neutral-400 hover:text-emerald-400"><Bookmark className="w-4 h-4" /></button>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Coda */}
        <div className="rounded-xl bg-neutral-900 p-4 space-y-2">
          <h3 className="font-semibold">Coda ({room.queue.length})</h3>
          <div className="max-h-56 overflow-y-auto space-y-1">
            {room.queue.map((t, i) => (
              <div key={t.qid} className={`flex items-center gap-2 rounded-lg p-1 ${i === room.index ? 'bg-emerald-500/20' : ''}`}>
                <button disabled={!canControl} onClick={() => act({ type: 'select', index: i })} className="flex-1 flex items-center gap-3 text-left min-w-0">
                  <img src={t.thumb} className="w-12 h-8 rounded object-cover" />
                  <span className="min-w-0">
                    <span className="block text-sm truncate">{t.title}</span>
                    <span className="block text-xs text-neutral-500">aggiunto da {t.by}</span>
                  </span>
                </button>
                <button onClick={() => save(t)} title="Salva nella playlist" className="p-1 text-neutral-500 hover:text-emerald-400"><Bookmark className="w-4 h-4" /></button>
                {canControl && <button onClick={() => act({ type: 'remove', qid: t.qid })} className="p-1 text-neutral-500 hover:text-red-400"><Trash2 className="w-4 h-4" /></button>}
              </div>
            ))}
          </div>
        </div>

        <PlaylistPanel pl={pl} name={name} note={plNote} canControl={canControl} onQueue={(tracks) => tracks.slice(0, 50).forEach((t) => socket.emit('add', t))} />

        {/* Chat */}
        <div className="rounded-xl bg-neutral-900 p-4 space-y-2">
          <div className="h-32 overflow-y-auto text-sm space-y-1">
            {chat.map((m, i) => (
              <div key={i}><b className="text-emerald-400">{m.name}:</b> {m.text}</div>
            ))}
          </div>
          <form onSubmit={send} className="flex gap-2">
            <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Scrivi un messaggio…" className="flex-1 rounded-full bg-neutral-800 px-4 py-2 text-sm outline-none" />
            <button className="rounded-full bg-neutral-700 p-2"><Send className="w-4 h-4" /></button>
          </form>
        </div>
      </aside>
    </div>
  );
}

const Center = ({ children }) => <div className="min-h-screen grid place-items-center text-neutral-300">{children}</div>;

// Chi arriva da un link di invito deve prima dire come si chiama (serve per chat, cronologia e playlist)
export default function Room({ roomId }) {
  const [name, setN] = useState(hasName() ? getName() : '');
  if (!name) return <NamePrompt onDone={(n) => { setName(n); setN(n); }} />;
  return <RoomInner roomId={roomId} name={name} />;
}

function NamePrompt({ onDone }) {
  const [v, setV] = useState('');
  return (
    <main className="grid min-h-dvh place-items-center p-6">
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onDone(v.trim().slice(0, 24)); }} className="w-full max-w-sm space-y-4 text-center">
        <h1 className="text-2xl font-bold">Come ti chiami?</h1>
        <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="Il tuo nome" className="w-full rounded-full bg-neutral-800 px-5 py-3 outline-none focus:ring-2 ring-emerald-500" />
        <button className="w-full rounded-full bg-emerald-500 py-3 font-semibold text-black">Entra nella stanza</button>
      </form>
    </main>
  );
}
