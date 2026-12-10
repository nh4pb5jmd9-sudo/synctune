import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import Home from './Home';
import Room from './Room';
import History from './History';

const m = location.pathname.match(/^\/room\/([\w-]+)/);
const page = m ? <Room roomId={m[1]} /> : location.pathname === '/history' ? <History /> : <Home />;
createRoot(document.getElementById('root')).render(page);
