import { useEffect, useRef, useState } from 'react';
import { Play, Pause, SkipBack, SkipForward, Copy, Check, Search, Send, Crown, Plus, Trash2, Users, Bookmark, History as HistoryIcon, Music2, ListMusic, Library, Disc3, Sparkles } from 'lucide-react';
import { socket, clientId, getName, setName, hasName, addHistory } from './lib';
import { usePlaylists, PlaylistPanel } from './Playlists';
import Player from './Player';

const fmt = (s) => { s = Math.max(0, Math.floor(s || 0)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const EMOJI = ['❤️', '🔥', '😂', '👏', '🎶'];
const TABS = [
  { id: 'now', label: 'Ora', Icon: Disc3, mobile: true },
  { id: 'queue', label: 'Coda', Icon: ListMusic },
  { id: 'search', label: 'Cerca', Icon: Search },
  { id: 'playlists', label: 'Playlist', Icon: Library },
  { id: 'room', label: 'Stanza', Icon: Users },
];

// La miniatura YouTube ha bande nere sopra e sotto: si ingrandisce per riempire il quadrato
function Cover({ track, className = '' }) {
  return (
    <div className={`relative overflow-hidden rounded-xl bg-white/5 ${className}`}>
      {track ? (
        <img src={`https://i.ytimg.com/vi/${track.videoId}/hqdefault.jpg`} alt="" className="absolute inset-0 h-full w-full scale-[1.34] object-cover" />
      ) : (
        <div className="grid h-full w-full place-items-center text-white/25"><Music2 className="h-1/2 w-1/2" /></div>
      )}
    </div>
  );
}

function useDesktop() {
  const q = '(min-width: 1024px)';
  const [d, setD] = useState(() => matchMedia(q).matches);
  useEffect(() => {
    const m = matchMedia(q);
    const f = () => setD(m.matches);
    m.addEventListener('change', f);
    return () => m.removeEventListener('change', f);
  }, []);
  return d;
}

function RoomInner({ roomId, name }) {
  const pl = usePlaylists(name);
  const isDesktop = useDesktop();
  const [tab, setTab] = useState('now');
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
  const [blocked, setBlocked] = useState(false);
  const [tap, setTap] = useState(0);
  const [msg, setMsg] = useState('');
  const [, tick] = useState(0);
  const roomRef = useRef(null);
  const listen = useRef({ qid: null, secs: 0, logged: false });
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
    const onReact = (e) => {
      const id = Math.random();
      setFloats((f) => [...f, { id, e, left: 5 + Math.random() * 85 }]);
      setTimeout(() => setFloats((f) => f.filter((x) => x.id !== id)), 2500);
    };
    const pull = () => (socket.connected ? socket.emit('sync') : socket.connect());
    const vis = () => document.visibilityState === 'visible' && pull();
    document.addEventListener('visibilitychange', vis);
    window.addEventListener('online', pull);
    const pullTimer = setInterval(pull, 10000);
    socket.on('connect', onConnect);
    socket.on('disconnect', () => setOnline(false));
    socket.on('state', setRoom);
    socket.on('chat', (m) => setChat((c) => [...c.slice(-49), m]));
    socket.on('react', onReact);
    socket.connect();
    const t = setInterval(() => tick((n) => n + 1), 500);
    const c = setInterval(() => socket.connected && calibrate(), 30000);
    return () => {
      socket.off(); socket.disconnect(); clearInterval(t); clearInterval(c); clearInterval(pullTimer);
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

  // Schermo acceso mentre suona (utile su telefono)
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

  if (err) return <Center>{err} <a href="/" className="ml-2 text-emerald-400 underline">Home</a></Center>;
  if (!room) return <Center>Connessione alla stanza…</Center>;

  const isHost = room.hostId === clientId;
  const canControl = isHost || room.shared;
  const track = room.queue[room.index];
  const next = room.queue[room.index + 1];
  const others = room.members.filter((m) => m.clientId !== clientId);
  const dur = track?.duration || liveDur;
  const cur = Math.min(dur || Infinity, Math.max(0, room.pb.position + (room.pb.playing ? ((serverNow() - room.pb.serverNow) / 1000) * room.pb.rate : 0)));
  const act = (a) => canControl && socket.emit('act', a);
  const view = isDesktop && tab === 'now' ? 'queue' : tab;
  const sub = track ? (track.by === 'Suggerito' ? 'suggerito automaticamente' : `aggiunto da ${track.by}`) : '';

  const save = (t) => {
    if (!pl.active) setPlNote('Crea prima una playlist (tab Playlist)');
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
    } catch (e2) {
      setResults([]); setSearchErr(e2.message);
    } finally { setSearching(false); }
  };
  const share = async () => {
    if (navigator.share) {
      try { await navigator.share({ title: 'SyncTune', text: 'Ascoltiamo musica insieme!', url: location.href }); return; } catch { return; }
    }
    await navigator.clipboard.writeText(location.href);
    setCopied(true); setTimeout(() => setCopied(false), 1500);
  };
  const send = (e) => { e.preventDefault(); if (msg.trim()) socket.emit('chat', msg); setMsg(''); };

  // ---------- pezzi riutilizzabili ----------
  const transport = (big) => (
    <div className="flex items-center justify-center gap-4">
      <button disabled={!canControl} onClick={() => act({ type: 'prev' })} className="p-2 text-white/80 disabled:opacity-30"><SkipBack /></button>
      <button
        disabled={!canControl || !track}
        onClick={() => act({ type: room.pb.playing ? 'pause' : 'play' })}
        className={`grid place-items-center rounded-full bg-white text-black shadow-lg disabled:opacity-30 ${big ? 'h-16 w-16' : 'h-11 w-11'}`}
      >
        {room.pb.playing ? <Pause /> : <Play />}
      </button>
      <button disabled={!canControl} onClick={() => act({ type: 'next' })} className="p-2 text-white/80 disabled:opacity-30"><SkipForward /></button>
    </div>
  );
  const progress = (
    <div className="flex items-center gap-3 text-xs text-white/50">
      <span className="w-10 text-right">{fmt(cur)}</span>
      <input
        type="range" min={0} max={dur || 1} step={1} value={cur}
        disabled={!canControl || !track}
        onChange={(e) => act({ type: 'seek', t: Number(e.target.value) })}
        className="flex-1 accent-emerald-400 disabled:opacity-60"
      />
      <span className="w-10">{fmt(dur)}</span>
    </div>
  );
  const rateSel = (
    <select
      disabled={!canControl} value={room.pb.rate}
      onChange={(e) => act({ type: 'rate', rate: Number(e.target.value) })}
      className="rounded-full bg-white/10 px-3 py-1 text-sm disabled:opacity-30"
    >
      {[0.75, 1, 1.25, 1.5, 2].map((r) => <option key={r} value={r} className="text-black">{r}x</option>)}
    </select>
  );
  const nowBlock = (
    <div className="mx-auto w-full max-w-sm space-y-4">
      <Cover track={track} className="aspect-square w-full shadow-2xl" />
      <div>
        <div className="text-xs uppercase tracking-widest text-emerald-400">{track ? 'In riproduzione' : 'Coda vuota'}</div>
        <h2 className="mt-1 text-xl font-bold leading-tight">{track?.title || 'Aggiungi un brano dalla ricerca'}</h2>
        {track && <p className="mt-1 text-sm text-white/50">{track.channel ? `${track.channel} · ` : ''}{sub}</p>}
      </div>
      {!isDesktop && (<>{progress}{transport(true)}<div className="flex justify-center">{rateSel}</div></>)}
      {(next || (track && room.autoplay)) && (
        <div className="glass flex items-center gap-3 !rounded-2xl p-3">
          {next
            ? <Cover track={next} className="h-10 w-10 shrink-0" />
            : <span className="grid h-10 w-10 shrink-0 place-items-center rounded-xl bg-white/5"><Sparkles className="h-5 w-5 text-emerald-400" /></span>}
          <div className="min-w-0">
            <div className="text-[11px] uppercase tracking-widest text-white/40">Prossimo</div>
            <div className="truncate text-sm">{next ? next.title : 'Un brano suggerito automaticamente'}</div>
          </div>
        </div>
      )}
      <div className="flex justify-center gap-2">
        {EMOJI.map((e) => <button key={e} onClick={() => socket.emit('react', e)} className="p-1 text-2xl transition active:scale-125">{e}</button>)}
      </div>
    </div>
  );

  return (
    <div className="min-h-dvh text-white">
      <Player
        track={track} pb={room.pb} serverNow={serverNow} tap={tap}
        onBlocked={setBlocked} onDuration={setLiveDur}
        onEnded={(qid) => socket.emit('ended', qid)}
      />

      <div className="mx-auto max-w-[1500px] lg:grid lg:h-dvh lg:grid-cols-[230px_minmax(0,1fr)_330px] lg:grid-rows-[minmax(0,1fr)] lg:gap-4 lg:p-4">
        {/* Barra laterale (PC) */}
        {isDesktop && (
          <nav className="glass flex min-h-0 flex-col gap-1 p-4">
            <div className="mb-5 flex items-center gap-2 text-lg font-bold">
              <span className="grid h-9 w-9 place-items-center rounded-full bg-emerald-500 text-black"><Music2 className="h-5 w-5" /></span>
              SyncTune
            </div>
            <div className="px-2 pb-1 text-xs uppercase tracking-widest text-white/40">Menu</div>
            {TABS.filter((t) => !t.mobile).map(({ id, label, Icon }) => (
              <button key={id} onClick={() => setTab(id)} className={`flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm ${view === id ? 'bg-white/10 text-white' : 'text-white/60 hover:bg-white/5'}`}>
                <Icon className="h-5 w-5" /> {label}
              </button>
            ))}
            <a href="/history" className="mt-auto flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm text-white/60 hover:bg-white/5"><HistoryIcon className="h-5 w-5" /> Cronologia</a>
          </nav>
        )}

        {/* Contenuto */}
        <main className="min-w-0 px-3 pb-44 pt-[max(0.75rem,env(safe-area-inset-top))] lg:glass lg:min-h-0 lg:overflow-y-auto lg:p-6 lg:pb-32">
          <header className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-sm">
              <span className={`h-2.5 w-2.5 rounded-full ${!online ? 'animate-pulse bg-red-500' : others.length ? 'animate-pulse bg-emerald-400' : 'bg-yellow-500'}`} />
              {!online ? 'Connessione persa, riconnessione…' : others.length ? `In ascolto con ${others.map((o) => o.name).join(', ')}` : 'In attesa che qualcuno si unisca…'}
              {rtt != null && <span className="text-white/40">· {rtt} ms</span>}
            </div>
            <div className="flex gap-2">
              {!isDesktop && <a href="/history" className="grid h-9 w-9 place-items-center rounded-full bg-white/10" title="Cronologia"><HistoryIcon className="h-4 w-4" /></a>}
              <button onClick={share} className="flex items-center gap-2 rounded-full bg-white/10 px-4 py-2 text-sm hover:bg-white/20">
                {copied ? <Check className="h-4 w-4 text-emerald-400" /> : <Copy className="h-4 w-4" />} Invita
              </button>
            </div>
          </header>

          {blocked && (
            <button onClick={() => setTap((n) => n + 1)} className="sticky top-2 z-40 mb-4 flex w-full items-center justify-center gap-2 rounded-full bg-emerald-500 py-3 font-semibold text-black shadow-lg">
              <Play className="h-5 w-5" /> Tocca per attivare l'audio
            </button>
          )}

          {view === 'now' && nowBlock}

          {view === 'queue' && (
            <section>
              <h2 className="mb-3 text-lg font-bold">Coda <span className="text-white/40">· {room.queue.length}</span></h2>
              {room.queue.length === 0 && <p className="py-10 text-center text-white/40">La coda è vuota. Cerca un brano o incolla un link.</p>}
              <div className="space-y-1">
                {room.queue.map((t, i) => (
                  <div key={t.qid} className={`flex items-center gap-2 rounded-2xl p-2 ${i === room.index ? 'bg-emerald-400/15' : 'hover:bg-white/5'}`}>
                    <button disabled={!canControl} onClick={() => act({ type: 'select', index: i })} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                      <Cover track={t} className="h-12 w-12 shrink-0" />
                      <span className="min-w-0">
                        <span className={`block truncate text-sm ${i === room.index ? 'font-semibold text-emerald-300' : ''}`}>{t.title}</span>
                        <span className="block text-xs text-white/40">{t.by === 'Suggerito' ? 'suggerito automaticamente' : `aggiunto da ${t.by}`}</span>
                      </span>
                    </button>
                    {t.duration > 0 && <span className="hidden text-xs text-white/40 sm:block">{fmt(t.duration)}</span>}
                    <button onClick={() => save(t)} title="Salva nella playlist" className="p-2 text-white/40 hover:text-emerald-400"><Bookmark className="h-4 w-4" /></button>
                    {canControl && <button onClick={() => act({ type: 'remove', qid: t.qid })} className="p-2 text-white/40 hover:text-red-400"><Trash2 className="h-4 w-4" /></button>}
                  </div>
                ))}
              </div>
            </section>
          )}

          {view === 'search' && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold">Cerca</h2>
              {canControl ? (
                <>
                  <form onSubmit={doSearch} className="flex gap-2">
                    <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Cerca o incolla un link…" className="flex-1 rounded-full bg-white/10 px-5 py-3 text-sm outline-none focus:ring-2 ring-emerald-400" />
                    <button className="rounded-full bg-emerald-500 px-4 text-black"><Search className="h-5 w-5" /></button>
                  </form>
                  {searching && <p className="text-sm text-white/50">Cerco…</p>}
                  {note && <p className="text-sm text-white/60">{note}</p>}
                  {searchErr && <p className="text-sm text-red-400">{searchErr}</p>}
                  <div className="space-y-1">
                    {results.map((r) => (
                      <div key={r.videoId} className="flex items-center gap-1 rounded-2xl p-2 hover:bg-white/5">
                        <button onClick={() => { socket.emit('add', r); setNote('Aggiunto: ' + r.title); }} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                          <Cover track={r} className="h-12 w-12 shrink-0" />
                          <span className="min-w-0 flex-1">
                            <span className="line-clamp-2 text-sm">{r.title}</span>
                            <span className="block truncate text-xs text-white/40">{r.channel}</span>
                          </span>
                          <Plus className="h-5 w-5 shrink-0 text-emerald-400" />
                        </button>
                        <button onClick={() => save(r)} title="Salva nella playlist" className="p-2 text-white/40 hover:text-emerald-400"><Bookmark className="h-4 w-4" /></button>
                      </div>
                    ))}
                  </div>
                </>
              ) : (
                <p className="py-8 text-center text-white/40">Solo l'Host (o chi ha il DJ condiviso) può cercare e aggiungere brani. Con il segnalibro puoi salvare nelle tue playlist i brani della coda.</p>
              )}
            </section>
          )}

          {view === 'playlists' && (
            <section className="space-y-3">
              <h2 className="text-lg font-bold">Le tue playlist</h2>
              <PlaylistPanel pl={pl} name={name} note={plNote} canControl={canControl} onQueue={(tracks) => tracks.slice(0, 50).forEach((t) => socket.emit('add', t))} />
            </section>
          )}

          {view === 'room' && (
            <section className="space-y-6">
              <div>
                <h2 className="mb-3 flex items-center gap-2 text-lg font-bold">Persone <span className="text-white/40">· {room.members.length}/{room.max || 5}</span></h2>
                <div className="space-y-1">
                  {room.members.map((m) => (
                    <div key={m.clientId} className="flex items-center gap-3 rounded-2xl bg-white/5 p-3 text-sm">
                      <span className="grid h-8 w-8 place-items-center rounded-full bg-emerald-500/20 font-semibold text-emerald-300">{m.name[0]?.toUpperCase()}</span>
                      <span className="flex-1">{m.name}{m.clientId === clientId ? ' (tu)' : ''}</span>
                      {m.clientId === room.hostId && <Crown className="h-4 w-4 text-yellow-400" />}
                      {isHost && m.clientId !== clientId && (
                        <button onClick={() => confirm(`Cedere il ruolo di Host a ${m.name}?`) && socket.emit('transferHost', m.clientId)} className="rounded-full bg-white/10 px-3 py-1 text-xs hover:bg-white/20">Cedi Host</button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
              {isHost ? (
                <div className="space-y-3 rounded-2xl bg-white/5 p-4 text-sm">
                  <label className="flex items-center justify-between">Modalità DJ condiviso
                    <input type="checkbox" checked={room.shared} onChange={() => socket.emit('toggleShared')} className="h-5 w-5 accent-emerald-500" />
                  </label>
                  <label className="flex items-center justify-between">Brano suggerito a fine coda
                    <input type="checkbox" checked={room.autoplay} onChange={() => socket.emit('toggleAutoplay')} className="h-5 w-5 accent-emerald-500" />
                  </label>
                </div>
              ) : (
                <p className="text-sm text-white/50">{room.shared ? 'DJ condiviso attivo: puoi controllare la musica.' : "Puoi solo ascoltare: la musica la controlla l'Host."}</p>
              )}
              <div>
                <h2 className="mb-3 text-lg font-bold">Chat</h2>
                <div className="mb-2 h-48 space-y-1 overflow-y-auto rounded-2xl bg-white/5 p-3 text-sm">
                  {chat.length === 0 && <p className="text-white/30">Nessun messaggio.</p>}
                  {chat.map((m, i) => <div key={i}><b className="text-emerald-400">{m.name}:</b> {m.text}</div>)}
                </div>
                <form onSubmit={send} className="flex gap-2">
                  <input value={msg} onChange={(e) => setMsg(e.target.value)} placeholder="Scrivi un messaggio…" className="flex-1 rounded-full bg-white/10 px-4 py-2 text-sm outline-none focus:ring-2 ring-emerald-400" />
                  <button className="rounded-full bg-white/10 p-2.5"><Send className="h-4 w-4" /></button>
                </form>
              </div>
            </section>
          )}
        </main>

        {/* Pannello "in riproduzione" (PC) */}
        {isDesktop && <aside className="glass min-h-0 overflow-y-auto p-5 pb-32">{nowBlock}</aside>}
      </div>

      {/* Barra player */}
      {isDesktop ? (
        <div className="fixed bottom-4 left-1/2 z-30 w-[min(980px,calc(100%-2rem))] -translate-x-1/2">
          <div className="glass flex items-center gap-4 p-3">
            <div className="flex w-64 min-w-0 items-center gap-3">
              <Cover track={track} className="h-12 w-12 shrink-0" />
              <div className="min-w-0">
                <div className="truncate text-sm font-semibold">{track?.title || 'Nessun brano'}</div>
                <div className="truncate text-xs text-white/50">{sub}</div>
              </div>
            </div>
            <div className="flex flex-1 flex-col gap-1">{transport(false)}{progress}</div>
            {rateSel}
          </div>
        </div>
      ) : (
        view !== 'now' && (
          <div className="fixed inset-x-0 z-30 px-3" style={{ bottom: 'calc(4rem + env(safe-area-inset-bottom))' }}>
            <div className="glass relative flex items-center gap-3 !rounded-2xl p-2 pb-3">
              <button onClick={() => setTab('now')} className="flex min-w-0 flex-1 items-center gap-3 text-left">
                <Cover track={track} className="h-11 w-11 shrink-0" />
                <div className="min-w-0">
                  <div className="truncate text-sm font-semibold">{track?.title || 'Nessun brano'}</div>
                  <div className="truncate text-xs text-white/50">{sub}</div>
                </div>
              </button>
              <button disabled={!canControl || !track} onClick={() => act({ type: room.pb.playing ? 'pause' : 'play' })} className="grid h-10 w-10 place-items-center rounded-full bg-white text-black disabled:opacity-30">
                {room.pb.playing ? <Pause className="h-5 w-5" /> : <Play className="h-5 w-5" />}
              </button>
              <button disabled={!canControl} onClick={() => act({ type: 'next' })} className="p-2 text-white/80 disabled:opacity-30"><SkipForward className="h-5 w-5" /></button>
              <div className="absolute inset-x-3 bottom-1 h-0.5 rounded bg-white/10"><div className="h-full rounded bg-emerald-400" style={{ width: `${dur ? (cur / dur) * 100 : 0}%` }} /></div>
            </div>
          </div>
        )
      )}

      {/* Barra di navigazione (telefono) */}
      {!isDesktop && (
        <nav className="glass fixed inset-x-0 bottom-0 z-30 grid grid-cols-5 !rounded-b-none pb-[env(safe-area-inset-bottom)]" style={{ minHeight: '4rem' }}>
          {TABS.map(({ id, label, Icon }) => (
            <button key={id} onClick={() => setTab(id)} className={`flex flex-col items-center justify-center gap-1 text-[11px] ${view === id ? 'text-emerald-400' : 'text-white/50'}`}>
              <Icon className="h-5 w-5" /> {label}
            </button>
          ))}
        </nav>
      )}

      {plNote && <div className="fixed inset-x-0 top-3 z-50 mx-auto w-fit rounded-full bg-emerald-500 px-4 py-2 text-sm font-semibold text-black shadow-lg">{plNote}</div>}
      <div className="pointer-events-none fixed inset-x-0 bottom-32 z-50 h-0">
        {floats.map((f) => <span key={f.id} className="float-emoji absolute text-4xl" style={{ left: `${f.left}%` }}>{f.e}</span>)}
      </div>
    </div>
  );
}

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
      <form onSubmit={(e) => { e.preventDefault(); if (v.trim()) onDone(v.trim().slice(0, 24)); }} className="glass w-full max-w-sm space-y-4 p-8 text-center">
        <h1 className="text-2xl font-bold">Come ti chiami?</h1>
        <input autoFocus value={v} onChange={(e) => setV(e.target.value)} placeholder="Il tuo nome" className="w-full rounded-full bg-white/10 px-5 py-3 outline-none focus:ring-2 ring-emerald-400" />
        <button className="w-full rounded-full bg-emerald-500 py-3 font-semibold text-black">Entra nella stanza</button>
      </form>
    </main>
  );
}

const Center = ({ children }) => <div className="grid min-h-dvh place-items-center text-white/70">{children}</div>;
