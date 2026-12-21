import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { productName } from './lib/productName';
import { markedWindowTitle } from './lib/devMarker';
import { initTheme } from './theme/theme';
import { installGlobalErrorHandlers } from './obs/obs';
import { installStaleChunkReload } from './lib/staleChunk';
import './styles.css';

document.title = markedWindowTitle(productName());
initTheme();
installGlobalErrorHandlers(window); // ticket 67: uncaught errors and rejections become local error records

installStaleChunkReload(window); // ticket 1859: an update replaced the lazy pieces under this window: reload once

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
// ticket 997: a browser tab served with data-idx-surface="browser" never loads the Electron app.
if (document.documentElement.dataset.idxSurface === 'browser') {
  void import('./browser/boot').then((m) => m.mountBrowser(root));
} else {
  createRoot(root).render(
    <StrictMode>
      <App />
    </StrictMode>,
  );
}
