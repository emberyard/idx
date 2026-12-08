import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import '@idx/tokens/tokens.css';
import './styles.css';
import { App } from './app';
import { Connection, pairedNow, socketUrl } from './connection';
import { relaySocket } from './relay';
import { bootPreview, previewConnection } from './preview';
import { applyTextScale } from './textScale';

applyTextScale();
const root = document.getElementById('root');
const preview = bootPreview();
if (root) createRoot(root).render(<StrictMode><App conn={preview ? previewConnection() : new Connection(socketUrl(), pairedNow, undefined, relaySocket)} /></StrictMode>);
