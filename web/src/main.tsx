import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/big-shoulders-display/500';
import '@fontsource/big-shoulders-display/800';
import '@fontsource/big-shoulders-display/900';
import '@fontsource/instrument-sans/400';
import '@fontsource/instrument-sans/600';
import '@fontsource-variable/jetbrains-mono';
import './styles.css';
import App from './App';
import { startBeacon } from './beacon';

startBeacon();
createRoot(document.getElementById('root')!).render(<StrictMode><App /></StrictMode>);
