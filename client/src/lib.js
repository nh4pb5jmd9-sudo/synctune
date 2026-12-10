import { io } from 'socket.io-client';

export const socket = io({ autoConnect: false });

export const clientId = (() => {
  let v = localStorage.getItem('st_cid');
  if (!v) { v = crypto.randomUUID(); localStorage.setItem('st_cid', v); }
  return v;
})();
export const getName = () => localStorage.getItem('st_name') || 'Ospite';
export const setName = (n) => localStorage.setItem('st_name', n);
