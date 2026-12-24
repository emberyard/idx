import { StrictMode, useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { QUICK_ENTRY } from '@idx/protocol/config-quick-entry';
import { createHostClient, type ReconnectingHostClient } from '../host/client';
import { bindHostClient, endpointOf } from '../host/hostSession';
import { preload } from '../host/preload';
import type { HostClient } from '../host/rpc';
import { installStaleChunkReload } from '../lib/staleChunk';
import { LookRoot } from '../look/look';
import { installGlobalErrorHandlers } from '../obs/obs';
import { IdxProvider } from '../store/context';
import { createIdxStore, type IdxStore } from '../store/store';
import { initTheme } from '../theme/theme';
import { quietClient } from './client';
import { QuickEntry } from './QuickEntry';
import '../styles.css';

/** ticket 1908: the Quick entry panel: the app's own store, actions and pickers on this Mac's host, without its windows, chats or terminals. */
interface Ready { client: HostClient; store: IdxStore }

function connect(host: ReconnectingHostClient): Ready {
  const client = quietClient(host);
  bindHostClient(() => client);
  return { client, store: createIdxStore(QUICK_ENTRY.windowId, { windowKind: 'view' }) };
}

function Boot() {
  const [ready, setReady] = useState<Ready | null>(null);
  useEffect(() => {
    let host: ReconnectingHostClient | null = null;
    const use = (ep: { port: number; token: string | null; address?: string }): void => {
      if (host) { host.setEndpoint(ep.port, ep.token, ep.address); return; }
      host = createHostClient(ep);
      setReady(connect(host));
    };
    if (preload().hostReady !== false) use({ port: preload().hostPort, token: preload().hostToken });
    // A restarted host moves its endpoint; main repeats the current one to a window that opened early (the client ignores nothing, so compare).
    let last = preload().hostReady !== false ? `${preload().hostPort}|${preload().hostToken}` : '';
    return preload().onHost((h) => {
      const ep = endpointOf(h);
      const key = `${ep.port}|${ep.token}`;
      if (key === last) return;
      last = key;
      use(ep);
    });
  }, []);
  if (!ready) return null;
  return <IdxProvider store={ready.store} client={ready.client}><LookRoot /><QuickEntry /></IdxProvider>;
}

document.title = QUICK_ENTRY.copy.name;
initTheme();
installGlobalErrorHandlers(window);
installStaleChunkReload(window);
const root = document.getElementById('root');
if (!root) throw new Error('missing #root');
createRoot(root).render(<StrictMode><Boot /></StrictMode>);
