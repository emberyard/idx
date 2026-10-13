import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { productName } from './lib/productName';
import { initTheme } from './theme/theme';
import { installGlobalErrorHandlers } from './obs/obs';
import './styles.css';

document.title = productName();
initTheme();
installGlobalErrorHandlers(window); // ticket 67: uncaught errors and rejections become local error records

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
