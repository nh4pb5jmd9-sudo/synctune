import { useState } from 'react';
import { Music2 } from 'lucide-react';
import { clientId, getName, setName } from './lib';

export default function Home() {
  const [name, setN] = useState(getName() === 'Ospite' ? '' : getName());
  const [busy, setBusy] = useState(false);

  const create = async () => {
    setBusy(true);
    setName(name.trim() || 'Host');
    const r = await fetch('/api/rooms', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ clientId }),
    });
    const { id } = await r.json();
    location.href = `/room/${id}`;
  };

  return (
    <main className="min-h-screen grid place-items-center bg-gradient-to-b from-emerald-900/40 to-neutral-950 p-6">
      <div className="w-full max-w-md text-center space-y-6">
        <div className="mx-auto w-16 h-16 rounded-2xl bg-emerald-500 grid place-items-center">
          <Music2 className="w-8 h-8 text-black" />
        </div>
        <h1 className="text-4xl font-bold">SyncTune</h1>
        <p className="text-neutral-400">Ascolta musica insieme, in perfetta sincronia, ovunque tu sia.</p>
        <input
          value={name}
          onChange={(e) => setN(e.target.value)}
          placeholder="Il tuo nome"
          className="w-full rounded-full bg-neutral-800 px-5 py-3 outline-none focus:ring-2 ring-emerald-500"
        />
        <button
          onClick={create}
          disabled={busy}
          className="w-full rounded-full bg-emerald-500 hover:bg-emerald-400 text-black font-semibold py-3 disabled:opacity-50"
        >
          Crea una stanza
        </button>
        <a href="/history" className="block text-sm text-emerald-400 underline">La mia cronologia e i riepiloghi mensili</a>
        <p className="text-xs text-neutral-500">Riceverai un link da inviare all'amico: la stanza resta sempre attiva.</p>
      </div>
    </main>
  );
}
