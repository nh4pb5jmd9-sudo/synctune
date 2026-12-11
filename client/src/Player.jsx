import { useEffect, useRef, useState } from 'react';
import { Play } from 'lucide-react';

let apiPromise;
const loadYT = () =>
  (apiPromise ??= new Promise((res) => {
    if (window.YT?.Player) return res(window.YT);
    const t = document.createElement('script');
    t.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(t);
    window.onYouTubeIframeAPIReady = () => res(window.YT);
  }));

// Player YouTube pilotato solo dallo stato del server (nessun controllo nativo => nessun "eco" di eventi)
export default function Player({ track, pb, serverNow, onEnded, onDuration }) {
  const wrap = useRef();
  const yt = useRef();
  const ready = useRef(false);
  const loaded = useRef({ qid: null, at: 0 });
  const [blocked, setBlocked] = useState(false);
  const durRef = useRef();
  durRef.current = onDuration;

  const target = () => (pb.playing ? pb.position + ((serverNow() - pb.serverNow) / 1000) * pb.rate : pb.position);

  const lastSeek = useRef(0);
  const seek = (p, t) => { lastSeek.current = Date.now(); p.seekTo(t, true); };
  const sync = (force = false) => {
    const p = yt.current;
    if (!ready.current || !p) return;
    if (!track) { p.stopVideo(); loaded.current.qid = null; return; }
    const d = p.getDuration?.();
    if (d > 0) durRef.current?.(d);
    const want = Math.max(0, target());
    if (loaded.current.qid !== track.qid) {
      loaded.current = { qid: track.qid, at: Date.now() };
      p.loadVideoById(track.videoId, want);
    }
    if (p.getPlaybackRate?.() !== pb.rate) p.setPlaybackRate(pb.rate);
    const grace = Date.now() - loaded.current.at < 1500;
    const st = p.getPlayerState();
    const cur = p.getCurrentTime?.() ?? 0;
    // Nessuna correzione mentre sta caricando o subito dopo un salto: evita blocchi a catena con connessione lenta
    const calm = force || (st !== 3 && Date.now() - lastSeek.current > 4000);
    if (pb.playing) {
      if (!grace && calm && Math.abs(cur - want) > (force ? 0.8 : 1.2)) seek(p, want);
      if (st !== 1 && st !== 3) p.playVideo();
      setBlocked(!grace && ![1, 3].includes(st));
    } else {
      p.pauseVideo();
      if (!grace && calm && Math.abs(cur - want) > 0.3) seek(p, want);
      setBlocked(false);
    }
  };
  const syncRef = useRef(sync);
  syncRef.current = sync;
  const endedRef = useRef(onEnded);
  endedRef.current = () => track && onEnded(track.qid);

  useEffect(() => {
    let dead = false;
    loadYT().then((YT) => {
      if (dead) return;
      const div = document.createElement('div');
      wrap.current.appendChild(div);
      yt.current = new YT.Player(div, {
        width: '100%',
        height: '100%',
        playerVars: { controls: 0, disablekb: 1, playsinline: 1, rel: 0, modestbranding: 1 },
        events: {
          onReady: () => { ready.current = true; syncRef.current(); },
          onStateChange: (e) => e.data === 0 && endedRef.current(),
        },
      });
    });
    const iv = setInterval(() => syncRef.current(), 1500); // correzione drift periodica
    return () => { dead = true; clearInterval(iv); yt.current?.destroy?.(); };
  }, []);

  useEffect(() => { sync(true); }, [track?.qid, pb]);

  // Solo audio: l'iframe YouTube resta fuori schermo (200x200), a video si vede solo la copertina
  return (
    <div className="relative mx-auto aspect-square w-full max-w-[16rem] sm:max-w-sm overflow-hidden rounded-2xl bg-neutral-900 shadow-2xl">
      <div ref={wrap} className="pointer-events-none fixed top-0 -left-[9999px] h-[200px] w-[200px]" />
      {track ? (
        <img src={track.thumb} alt="" className="h-full w-full object-cover" />
      ) : (
        <div className="grid h-full place-items-center text-neutral-500">Nessun brano in riproduzione</div>
      )}
      {blocked && (
        <button
          onClick={() => { yt.current.playVideo(); syncRef.current(); }}
          className="absolute inset-0 grid place-items-center bg-black/70"
        >
          <span className="flex items-center gap-2 rounded-full bg-emerald-500 px-5 py-3 font-semibold text-black">
            <Play className="h-5 w-5" /> Tocca per attivare l'audio
          </span>
        </button>
      )}
    </div>
  );
}
