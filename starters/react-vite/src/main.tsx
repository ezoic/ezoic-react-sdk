import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import Game from './Game';
import './style.css';
const root = document.getElementById('root');
if (!root) throw new Error('Missing game root');
createRoot(root).render(
  <StrictMode>
    <Game />
  </StrictMode>,
);
