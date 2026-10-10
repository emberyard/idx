import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './app/App';
import { PRODUCT_NAME } from '#config';
import { initTheme } from './theme/theme';
import './styles.css';

document.title = PRODUCT_NAME;
initTheme();

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
