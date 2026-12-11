import { io } from 'socket.io-client';

export const socket = io({ autoConnect: false, transports: ['websocket', 'polling'], reconnectionDelayMax: 3000 });

export const clientId = (() => {
  let v = localStorage.getItem('st_cid');
  if (!v) { v = crypto.randomUUID(); localStorage.setItem('st_cid', v); }
  return v;
})();
export const getName = () => localStorage.getItem('st_name') || 'Ospite';
export const setName = (n) => localStorage.setItem('st_name', n);

// ---------- Cronologia ascolti (salvata nel browser di chi ascolta) ----------
const HKEY = 'st_history';
const GENRES = {
  'Rap / Hip hop': ['rap', 'hip hop', 'hip-hop', 'trap', 'drill', 'freestyle'],
  'Reggaeton / Latino': ['reggaeton', 'latino', 'latin', 'bachata', 'salsa', 'perreo', 'cumbia'],
  'Elettronica / Dance': ['edm', 'remix', 'house', 'techno', 'dance', 'club', 'electro', 'dj'],
  'Rock / Metal': ['rock', 'metal', 'punk', 'grunge'],
  'R&B / Soul': ['r&b', 'rnb', 'soul'],
  'Jazz / Blues': ['jazz', 'blues'],
  'Classica': ['classical', 'orchestra', 'symphony', 'piano'],
  'Lo-fi / Chill': ['lofi', 'lo-fi', 'chill', 'ambient'],
  'Indie / Alternative': ['indie', 'alternative'],
  'Country / Folk': ['country', 'folk'],
  'Pop': ['pop'],
};
const esc = (k) => k.replace(/[.*+?^$()|[\]\\{}]/g, '\\$&');
// Stile stimato da titolo, canale e tag del video (approssimativo)
export function guessGenre(t) {
  const s = (t.title + ' ' + (t.channel || '') + ' ' + (t.tags || []).join(' ')).toLowerCase();
  for (const [g, keys] of Object.entries(GENRES))
    if (keys.some((k) => new RegExp('(^|[^a-z0-9])' + esc(k) + '([^a-z0-9]|$)').test(s))) return g;
  return 'Altro';
}
export const getHistory = () => { try { return JSON.parse(localStorage.getItem(HKEY)) || []; } catch { return []; } };
export function addHistory(t) {
  const h = getHistory();
  h.push({ videoId: t.videoId, title: t.title, thumb: t.thumb, channel: t.channel || '', genre: guessGenre(t), ts: Date.now() });
  try { localStorage.setItem(HKEY, JSON.stringify(h.slice(-3000))); } catch {}
}
export const clearHistory = () => localStorage.removeItem(HKEY);

export const hasName = () => !!localStorage.getItem('st_name');

// ---------- Playlist personali (salvate su questo dispositivo, divise per nome) ----------
const PKEY = 'st_playlists';
const norm = (n) => (n || '').trim().toLowerCase();
const readAll = () => { try { return JSON.parse(localStorage.getItem(PKEY)) || {}; } catch { return {}; } };
export const getPlaylists = (name) => readAll()[norm(name)] || [];
export const savePlaylists = (name, list) => {
  const o = readAll();
  o[norm(name)] = list;
  try { localStorage.setItem(PKEY, JSON.stringify(o)); } catch {}
};
