import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@idx/tokens/tokens.css';
import './styles.css';
import { App } from './app';
import { Connection, pairedNow, socketUrl } from './connection';
import { applyTextScale } from './textScale';

applyTextScale();
const root = document.getElementById('root');
if (root) createRoot(root).render(<StrictMode><App conn={new Connection(socketUrl(), pairedNow)} /></StrictMode>);
