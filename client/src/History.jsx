import { useMemo, useState } from 'react';
import { ArrowLeft, ChevronLeft, ChevronRight, Trash2 } from 'lucide-react';
import { getHistory, clearHistory } from './lib';

const ym = (ts) => { const d = new Date(ts); return d.getFullYear() * 12 + d.getMonth(); };
const label = (n) => new Date(Math.floor(n / 12), n % 12, 1).toLocaleDateString('it-IT', { month: 'long', year: 'numeric' });
const top = (items, key) => {
  const c = new Map();
  items.forEach((i) => c.set(key(i), (c.get(key(i)) || 0) + 1));
  return [...c.entries()].sort((a, b) => b[1] - a[1]);
};

export default function History() {
  const [all, setAll] = useState(getHistory());
  const nowM = ym(Date.now());
  const [m, setM] = useState(nowM);
  const items = useMemo(() => all.filter((h) => ym(h.ts) === m).sort((a, b) => b.ts - a.ts), [all, m]);
  const songs = top(items, (h) => h.videoId);
  const genres = top(items, (h) => h.genre);
  const bestSong = songs[0] && { ...items.find((h) => h.videoId === songs[0][0]), n: songs[0][1] };
  const bestGenre = genres.find((g) => g[0] !== 'Altro') || genres[0];

  const wipe = () => {
    if (confirm('Cancellare tutta la cronologia?')) { clearHistory(); setAll([]); }
  };

  return (
    <main className="mx-auto min-h-dvh max-w-2xl space-y-5 p-4">
      <button onClick={() => history.back()} className="flex items-center gap-2 text-sm text-neutral-400"><ArrowLeft className="h-4 w-4" /> Indietro</button>
      <h1 className="text-2xl font-bold">La tua cronologia</h1>

      <div className="flex items-center justify-between rounded-xl bg-neutral-900 p-3">
        <button onClick={() => setM(m - 1)} className="p-2"><ChevronLeft /></button>
        <span className="font-semibold capitalize">{label(m)}</span>
        <button onClick={() => setM(Math.min(nowM, m + 1))} className="p-2"><ChevronRight /></button>
      </div>

      {items.length === 0 ? (
        <p className="py-10 text-center text-neutral-500">Nessun ascolto in questo mese. Un brano viene registrato dopo 30 secondi di ascolto.</p>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            <div className="rounded-xl bg-neutral-900 p-4">
              <div className="text-xs uppercase tracking-widest text-neutral-500">Ascolti</div>
              <div className="mt-1 text-3xl font-bold">{items.length}</div>
            </div>
            <div className="rounded-xl bg-neutral-900 p-4 sm:col-span-2">
              <div className="text-xs uppercase tracking-widest text-emerald-400">Canzone più ascoltata</div>
              <div className="mt-2 flex items-center gap-3">
                <img src={bestSong.thumb} className="h-12 w-12 rounded object-cover" />
                <div className="min-w-0">
                  <div className="truncate font-semibold">{bestSong.title}</div>
                  <div className="text-xs text-neutral-500">{bestSong.n} {bestSong.n === 1 ? 'volta' : 'volte'}</div>
                </div>
              </div>
            </div>
          </div>

          <div className="space-y-2 rounded-xl bg-neutral-900 p-4">
            <div className="text-xs uppercase tracking-widest text-emerald-400">Stile più ascoltato</div>
            <div className="text-xl font-bold">{bestGenre[0]}</div>
            {genres.map(([g, n]) => (
              <div key={g} className="flex items-center gap-2 text-sm">
                <span className="w-40 truncate text-neutral-300">{g}</span>
                <div className="h-2 flex-1 rounded bg-neutral-800"><div className="h-2 rounded bg-emerald-500" style={{ width: `${(n / items.length) * 100}%` }} /></div>
                <span className="w-10 text-right text-neutral-500">{Math.round((n / items.length) * 100)}%</span>
              </div>
            ))}
            <p className="pt-1 text-xs text-neutral-600">Lo stile è stimato da titolo, canale e tag del video, quindi può non essere preciso.</p>
          </div>

          <div className="space-y-1 rounded-xl bg-neutral-900 p-4">
            <h2 className="mb-2 font-semibold">Cronologia</h2>
            {items.map((h, i) => (
              <div key={i} className="flex items-center gap-3 py-1">
                <img src={h.thumb} className="h-10 w-10 rounded object-cover" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-sm">{h.title}</div>
                  <div className="text-xs text-neutral-500">{new Date(h.ts).toLocaleString('it-IT', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })} · {h.genre}</div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}

      {all.length > 0 && (
        <button onClick={wipe} className="mx-auto flex items-center gap-2 text-sm text-neutral-500 hover:text-red-400"><Trash2 className="h-4 w-4" /> Cancella cronologia</button>
      )}
    </main>
  );
}
