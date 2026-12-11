import { useState } from 'react';
import { Plus, Trash2 } from 'lucide-react';
import { getPlaylists, savePlaylists } from './lib';

const slim = (t) => ({ videoId: t.videoId, title: t.title, thumb: t.thumb, channel: t.channel || '', duration: t.duration || 0 });

export function usePlaylists(name) {
  const [lists, setLists] = useState(() => getPlaylists(name));
  const [activeId, setActiveId] = useState(() => getPlaylists(name)[0]?.id || null);
  const commit = (next) => { setLists(next); savePlaylists(name, next); };
  const active = lists.find((l) => l.id === activeId) || lists[0] || null;
  return {
    lists, active, setActiveId,
    create: (n) => {
      const l = { id: Math.random().toString(36).slice(2, 8), name: n.trim().slice(0, 40), tracks: [] };
      commit([...lists, l]);
      setActiveId(l.id);
    },
    remove: (id) => commit(lists.filter((l) => l.id !== id)),
    addTrack: (t) => {
      if (!active) return false;
      if (active.tracks.some((x) => x.videoId === t.videoId)) return 'dup';
      commit(lists.map((l) => (l.id === active.id ? { ...l, tracks: [...l.tracks, slim(t)] } : l)));
      return true;
    },
    removeTrack: (pid, vid) => commit(lists.map((l) => (l.id === pid ? { ...l, tracks: l.tracks.filter((x) => x.videoId !== vid) } : l))),
  };
}

export function PlaylistPanel({ pl, name, note, canControl, onQueue }) {
  const [newName, setNewName] = useState('');
  const { lists, active } = pl;
  return (
    <div className="space-y-3 rounded-xl bg-neutral-900 p-4">
      <h3 className="font-semibold">Playlist di {name}</h3>
      <form
        onSubmit={(e) => { e.preventDefault(); if (newName.trim()) { pl.create(newName); setNewName(''); } }}
        className="flex gap-2"
      >
        <input value={newName} onChange={(e) => setNewName(e.target.value)} placeholder="Nuova playlist…" className="flex-1 rounded-full bg-neutral-800 px-4 py-2 text-sm outline-none" />
        <button className="rounded-full bg-emerald-500 p-2 text-black"><Plus className="h-4 w-4" /></button>
      </form>
      {lists.length > 0 && (
        <select value={active?.id || ''} onChange={(e) => pl.setActiveId(e.target.value)} className="w-full rounded bg-neutral-800 px-3 py-2 text-sm">
          {lists.map((l) => <option key={l.id} value={l.id}>{l.name} ({l.tracks.length})</option>)}
        </select>
      )}
      {note && <p className="text-xs text-emerald-400">{note}</p>}
      {active && (
        <>
          <div className="flex gap-2 text-xs">
            {canControl && active.tracks.length > 0 && (
              <button onClick={() => onQueue(active.tracks)} className="rounded-full bg-neutral-800 px-3 py-1 hover:bg-neutral-700">Aggiungi tutta in coda</button>
            )}
            <button onClick={() => confirm(`Eliminare la playlist "${active.name}"?`) && pl.remove(active.id)} className="ml-auto text-neutral-500 hover:text-red-400">Elimina playlist</button>
          </div>
          <div className="max-h-48 space-y-1 overflow-y-auto">
            {active.tracks.length === 0 && <p className="text-xs text-neutral-500">Vuota: usa il segnalibro vicino ai brani per salvarli qui.</p>}
            {active.tracks.map((t) => (
              <div key={t.videoId} className="flex items-center gap-2 p-1">
                <img src={t.thumb} className="h-7 w-10 rounded object-cover" />
                <span className="flex-1 truncate text-sm">{t.title}</span>
                {canControl && <button onClick={() => onQueue([t])} title="Aggiungi in coda" className="p-1"><Plus className="h-4 w-4" /></button>}
                <button onClick={() => pl.removeTrack(active.id, t.videoId)} className="p-1 text-neutral-500 hover:text-red-400"><Trash2 className="h-4 w-4" /></button>
              </div>
            ))}
          </div>
        </>
      )}
      {!canControl && <p className="text-xs text-neutral-500">Per mettere brani in coda serve il controllo (Host o DJ condiviso).</p>}
      <p className="text-xs text-neutral-600">Salvate su questo dispositivo, sotto il nome "{name}".</p>
    </div>
  );
}
