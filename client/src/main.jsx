import React from 'react';
import { createRoot } from 'react-dom/client';
import './index.css';
import Home from './Home';
import Room from './Room';

const m = location.pathname.match(/^\/room\/([\w-]+)/);
createRoot(document.getElementById('root')).render(m ? <Room roomId={m[1]} /> : <Home />);
