import { PRODUCT_NAME } from '#config';
import { PlugZap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createHostClient, type ReconnectingHostClient, untypedClient } from '../host/client';
import { preload } from '../host/preload';
import type { HostClient } from '../host/rpc';
import { CommandPalette } from '../palette/CommandPalette';
import { BrowserView } from '../panel/BrowserView';
import { DiffView } from '../panel/DiffView';
import { FilesView } from '../panel/FilesView';
import { RightPanel } from '../panel/RightPanel';
import { TerminalPanel } from '../panel/TerminalPanel';
import { SettingsNav } from '../settings/SettingsNav';
import { SettingsView } from '../settings/SettingsView';
import { AppShell } from '../shell/AppShell';
import { ProjectStrip } from '../shell/ProjectStrip';
import { TopBar } from '../shell/TopBar';
import { NeedsYouRail } from '../sidebar/NeedsYouRail';
import { Sidebar } from '../sidebar/Sidebar';
import { IdxProvider, useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { hydrate, loadSessions, refresh } from '../store/hydrate';
import { activeFrom } from '../store/reduce';
import { createLazyRegistry, TerminalRegistryProvider } from '../terminal';
import { modeForProject } from '../store/modes';
import { createIdxStore, type IdxStore } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { Button, EmptyState, Skeleton, ToastViewport } from '../ui';
import { ChatView } from './ChatView';
import { ErrorBoundary } from './ErrorBoundary';
import { useGlobalShortcuts } from './useGlobalShortcuts';

function useHydration() {
  const client = useClient();
  const store = useIdxStore();
  const [nonce, setNonce] = useState(0);
  useEffect(() => {
    let cancelled = false;
    let off: () => void = () => {};
    void hydrate(client, store).then((f) => { if (cancelled) f(); else off = f; });
    return () => { cancelled = true; off(); };
  }, [client, store, nonce]);
  // After a reconnect (host restart or socket drop) quietly re-sync; the boot skeleton is not shown again.
  const connection = useIdx((s) => s.connection);
  const wasClosed = useRef(false);
  useEffect(() => {
    if (connection === 'closed') wasClosed.current = true;
    else if (connection === 'open' && wasClosed.current) {
      wasClosed.current = false;
      void refresh(client, store);
    }
  }, [connection, client, store]);
  return () => setNonce((n) => n + 1);
}

/** Desktop → renderer signals that are not keyboard shortcuts (notification clicks, window moves). */
function useDesktopSignals() {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  useEffect(() => {
    const offFocus = preload().onFocusSession(({ projectId, sessionId }) => {
      void actions.openProject(projectId);
      actions.selectSession(projectId, sessionId);
    });
    // Main moved a project in/out of this window (drag, "Move to window") or restored it.
    const offWindow = preload().onWindowState((w) => {
      store.setState({ windowProjectIds: w.projectIds, activeProjectId: activeFrom(w) });
      for (const id of w.projectIds) if (!store.getState().sessionsLoad[id]) void loadSessions(client, store, id);
    });
    return () => { offFocus(); offWindow(); };
  }, [actions, client, store]);
}

function Root() {
  const retry = useHydration();
  useGlobalShortcuts();
  useDesktopSignals();
  const boot = useIdx((s) => s.boot);
  const connection = useIdx((s) => s.connection);
  const view = useIdx((s) => s.view);
  const projectId = useIdx((s) => s.activeProjectId);

  if (boot.status === 'idle' || boot.status === 'loading') {
    return (
      <div role="status" aria-label={`Starting ${PRODUCT_NAME}`} className="flex h-full flex-col">
        <div className="h-topbar border-b border-border" />
        <div className="flex flex-1">
          <div className="w-sidebar bg-sidebar p-2"><Skeleton className="h-session-card w-full rounded-md" /></div>
          <div className="flex-1" />
        </div>
      </div>
    );
  }
  if (boot.status === 'error') {
    return (
      <div className="flex h-full items-center justify-center">
        <EmptyState tone="error" icon={PlugZap} title={`Can't reach the ${PRODUCT_NAME} host`} description={boot.error}
          action={<Button onClick={retry}>Try again</Button>} />
      </div>
    );
  }
  return (
    <>
      <AppShell
        topBar={<TopBar strip={<ProjectStrip />} />}
        sidebar={view === 'settings' ? <SettingsNav /> : <Sidebar rail={<NeedsYouRail />} />}
        main={view === 'settings' ? <SettingsView /> : <ChatView />}
        panel={projectId ? (
          <ErrorBoundary label="This panel">
            <RightPanel views={{
              files: <FilesView projectId={projectId} />,
              browser: <BrowserView projectId={projectId} />,
              diff: <DiffView projectId={projectId} />,
              terminal: <TerminalPanel projectId={projectId} />,
            }} />
          </ErrorBoundary>
        ) : null}
      />
      {connection === 'closed' ? (
        <div role="status" className="fixed bottom-3 left-1/2 z-50 -translate-x-1/2 rounded-full border border-border bg-warning-surface px-3 py-1 text-xs text-warning-foreground">
          Reconnecting to the host…
        </div>
      ) : null}
      <CommandPalette />
      <ToastViewport />
    </>
  );
}

type Endpoint = { port: number; token: string | null };
/** A host client that may follow a restarted host (the real one does; test fakes need not). */
type Connect = (ep: Endpoint) => HostClient & Partial<Pick<ReconnectingHostClient, 'setEndpoint'>>;
const defaultConnect: Connect = (ep) => createHostClient(ep);

/**
 * The first window opens while the host boots. Until the endpoint arrives it shows a token-styled
 * "Starting…" frame (same shape as the boot skeleton, draggable top bar); then it connects and hydrates.
 */
function Starting() {
  return (
    <div role="status" aria-label={`Starting ${PRODUCT_NAME}`} className="flex h-full flex-col bg-background">
      <div className="app-drag h-topbar border-b border-border" />
      <div className="flex flex-1">
        <div className="w-sidebar bg-sidebar p-2"><Skeleton className="h-session-card w-full rounded-md" /></div>
        <div className="flex flex-1 items-center justify-center">
          <p className="animate-pulse-status text-sm text-muted-foreground">Starting {PRODUCT_NAME}…</p>
        </div>
      </div>
    </div>
  );
}

function Connected({ endpoint, connect, store: injectedStore }: { endpoint: Endpoint; connect: Connect; store?: IdxStore | undefined }) {
  const [client] = useState<HostClient>(() => {
    const c = connect(endpoint);
    let last = endpoint;
    // A host restart moves the endpoint; the wake-up for an early window repeats the current one (ignored).
    preload().onHost((h) => {
      if (h.port === last.port && h.token === last.token) return;
      last = h;
      c.setEndpoint?.(h.port, h.token);
    });
    return c;
  });
  return <Wired client={client} store={injectedStore} />;
}

function Wired({ client, store: injectedStore }: { client: HostClient; store?: IdxStore | undefined }) {
  const [terminals] = useState(() => createLazyRegistry(untypedClient(client)));
  const [store] = useState(() => injectedStore ?? createIdxStore(preload().windowId, {
    draft: { model: null, mode: modeForProject(null), profileId: usePrefs.getState().defaultProfileId },
  }));
  return (
    <IdxProvider store={store} client={client}>
      <TerminalRegistryProvider registry={terminals}>
        <div data-testid="app-root" className="h-full">
          <Root />
        </div>
      </TerminalRegistryProvider>
    </IdxProvider>
  );
}

export function App({ client, store, connect = defaultConnect }: { client?: HostClient; store?: IdxStore; connect?: Connect } = {}) {
  const [endpoint, setEndpoint] = useState<Endpoint | null>(() =>
    client || preload().hostReady === false ? null : { port: preload().hostPort, token: preload().hostToken });
  useEffect(() => {
    if (client || endpoint) return undefined;
    return preload().onHost((h) => setEndpoint({ port: h.port, token: h.token }));
  }, [client, endpoint]);
  if (client) return <Wired client={client} store={store} />;
  if (!endpoint) return <Starting />;
  return <Connected endpoint={endpoint} connect={connect} store={store} />;
}
