import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/big-shoulders-display/500';
import '@fontsource/big-shoulders-display/800';
import '@fontsource/big-shoulders-display/900';
import '@fontsource/instrument-sans/400';
import '@fontsource/instrument-sans/600';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
// film grain as a small PNG tile, made once (an SVG feTurbulence layer over the viewport is costly in Safari)
{
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d')!, d = g.createImageData(128, 128);
  for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; }
  g.putImageData(d, 0, 0);
  document.documentElement.style.setProperty('--grain', `url(${c.toDataURL()})`);
}
import App from './App';
import { startBeacon } from './beacon';

startBeacon();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
