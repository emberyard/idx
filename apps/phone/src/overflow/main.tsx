import { StrictMode, useEffect } from 'react';
import { createRoot } from 'react-dom/client';
import { OVERFLOW_REPLY, OWNER_TABLE } from '@idx/protocol/config-overflow';
import { RichText } from '../parts/rich';
import '@idx/tokens/tokens.css';
import '../styles.css';

function Page() {
  useEffect(() => {
    document.documentElement.dataset.overflowReady = '';
  }, []);
  return (
    <div data-overflow-root className="rich">
      <div data-overflow-pane style={{ padding: 16 }}>
        <section data-fixture="owner-table"><RichText text={OWNER_TABLE} /></section>
        <section data-fixture="reply"><RichText text={OVERFLOW_REPLY} /></section>
      </div>
    </div>
  );
}

const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<StrictMode><Page /></StrictMode>);
