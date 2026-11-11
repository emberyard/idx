import { RENDERER } from '#config';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { initTheme } from '../src/theme/theme';
import { KitOverlays, KitSheet } from '../src/ui/__kit__/KitSheet';
import { installCapturePreload } from './preloadStub';
import '../src/styles.css';

// ticket 1164: the kit sheet page (dev server only: `kitsheet.html`). ?theme=light|dark  ?scene=sheet|overlays|dialog  ?zoom=1.15
const q = new URLSearchParams(location.search);
const theme = q.get('theme') === 'light' ? 'light' : 'dark';
localStorage.setItem(RENDERER.storage.theme, theme);
document.documentElement.dataset.theme = theme;
installCapturePreload();
initTheme();
const zoom = Number(q.get('zoom') ?? '1');
if (zoom !== 1) document.documentElement.style.zoom = String(zoom);
const scene = q.get('scene') ?? 'sheet';
createRoot(document.getElementById('root')!).render(<StrictMode>{scene === 'sheet' ? <KitSheet /> : <KitOverlays dialog={scene === 'dialog'} />}</StrictMode>);
