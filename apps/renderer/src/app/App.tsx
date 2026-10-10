import { PRODUCT_NAME } from '#config';
import { PlugZap } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { createHostClient, untypedClient } from '../host/client';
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
import { createDefaultRegistry, TerminalRegistryProvider } from '../terminal';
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

/** Desktop → renderer signals that are not keyboard shortcuts (notification clicks, File menu). */
function useDesktopSignals() {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  useEffect(() => {
    const offFocus = preload().onFocusSession(({ projectId, sessionId }) => {
      void actions.openProject(projectId);
      actions.selectSession(projectId, sessionId);
    });
    const offMenu = preload().onMenuCommand((c) => { if (c === 'open-project') void actions.addFolder(); });
    // Main moved a project in/out of this window (drag, "Move to window") or restored it.
    const offWindow = preload().onWindowState((w) => {
      store.setState({ windowProjectIds: w.projectIds, activeProjectId: w.activeProjectId ?? w.projectIds[0] ?? null });
      for (const id of w.projectIds) if (!store.getState().sessionsLoad[id]) void loadSessions(client, store, id);
    });
    return () => { offFocus(); offMenu(); offWindow(); };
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

export function App({ client: injected, store: injectedStore }: { client?: HostClient; store?: IdxStore } = {}) {
  const [client] = useState<HostClient>(() => {
    if (injected) return injected;
    const c = createHostClient({ port: preload().hostPort, token: preload().hostToken });
    preload().onHost((h) => c.setEndpoint(h.port, h.token));
    return c;
  });
  const [terminals] = useState(() => createDefaultRegistry(untypedClient(client)));
  const [store] = useState(() => injectedStore ?? createIdxStore(preload().windowId, {
    draft: { model: null, mode: usePrefs.getState().defaultMode, profileId: usePrefs.getState().defaultProfileId },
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
