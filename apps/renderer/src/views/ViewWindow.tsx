import { useWaitingChats } from '../store/useWaiting';
import { keysFor, RENDERER } from '#config';
import { ArrowDownToLine, PictureInPicture2 } from 'lucide-react';
import { useEffect, useRef } from 'react';
import type { View } from '../host/rpc';
import { productName } from '../lib/productName';
import { markedWindowTitle } from '../lib/devMarker';
import { ChatView } from '../app/ChatView';
import { SessionHeader } from '../chat/SessionHeader';
import { ErrorBoundary } from '../app/ErrorBoundary';
import { useShortcuts } from '../keys/shortcuts';
import { preload } from '../host/preload';
import { BrowserView } from '../panel/BrowserView';
import { DiffView } from '../panel/DiffView';
import { FileView } from '../details/FileView';
import { joinPath } from '../lib/fileUrl';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadMessages, loadSessions } from '../store/hydrate';
import { myViews, selectActiveSessionId, viewWindowTitle } from '../store/selectors';
import { TerminalView } from '../terminal';
import { Button, EmptyState, StatusGlyph, Tooltip, ToastViewport } from '../ui';
import { glyphFor } from '../sidebar/status';
import { useAskStop } from '../composer/useRequestStop';

/** The view this window shows, as a store "front" (project + session), so ChatView / Composer work unchanged. */
function useFrontView(view: View | undefined) {
  const store = useIdxStore();
  const client = useClient();
  // ticket 86: re-asserted whenever the front drifts from the view (not only when the view changes), so nothing that
  // touches this window's front project (a window record echo, a reconnect) can leave the pop-out on Home.
  const drifted = useIdx((s) => !!view && (s.activeProjectId !== view.projectId
    || (!!view.ref.sessionId && s.activeSessionByProject[view.projectId] !== view.ref.sessionId)));
  useEffect(() => {
    if (!view) return;
    const p = view.projectId;
    const sessionId = view.ref.sessionId;
    store.setState((s) => ({
      activeProjectId: p,
      windowProjectIds: [p],
      view: 'chat',
      ...(sessionId ? { activeSessionByProject: { ...s.activeSessionByProject, [p]: sessionId } } : {}),
    }));
    if (!store.getState().sessionsLoad[p]) void loadSessions(client, store, p);
    if (sessionId && !store.getState().messagesLoad[sessionId]) void loadMessages(client, store, sessionId);
  }, [view, drifted, store, client]);
}

function ViewBody({ view }: { view: View }) {
  const cwd = useIdx((s) => s.projects[view.projectId]?.path ?? '');
  switch (view.kind) {
    case 'session':
      return <ChatView />;
    case 'terminal':
      if (!view.ref.terminalId || !cwd) return null;
      return (
        <div className="relative min-h-0 flex-1 bg-well p-3">
          <TerminalView terminalId={view.ref.terminalId} visible
            open={{ projectId: view.projectId, cwd, ...RENDERER.terminalInitial, ...(view.ref.launch ? { launch: view.ref.launch, restore: true } : {}) }} />
        </div>
      );
    case 'diff':
      return <div className="flex min-h-0 flex-1 flex-col"><DiffView projectId={view.projectId} /></div>;
    case 'browser':
      return view.ref.tabId
        ? <div className="flex min-h-0 flex-1 flex-col"><BrowserView projectId={view.projectId} tabId={view.ref.tabId} /></div>
        : null;
    case 'file':
      return view.ref.path && cwd
        ? <div className="flex min-h-0 flex-1 flex-col overflow-auto"><FileView root={cwd} path={joinPath(cwd, view.ref.path)} /></div>
        : null;
  }
}

/**
 * ticket 7: a popped-out window (Confluence 224657557 §5): slim chrome — the title ("chat — project"), its own
 * attention dot, Dock back — and the one view, fully working (a chat keeps its composer and approvals; a terminal
 * is the real PTY). No strip, no sidebar, no panel. Closing the window docks the view back (main does it).
 */
export function ViewWindow() {
  // The first view placed in this window (Phase 1: one per window). A stable reference: the store's own object.
  const view = useIdx((s) => myViews(s)[0]);
  const actions = useActions();
  useFrontView(view);
  // Its view went away (archived, or docked from another window): nothing left to show, so the window goes too.
  const had = useRef(false);
  useEffect(() => {
    if (view) had.current = true;
    else if (had.current) void actions.dockBack();
  }, [view, actions]);
  const title = useIdx((s) => (view ? viewWindowTitle(s, view, productName()) : productName()));
  const shownTitle = markedWindowTitle(title);
  useEffect(() => { document.title = shownTitle; }, [shownTitle]);
  const status = useIdx((s) => (view?.kind === 'session' ? s.sessions[view.ref.sessionId ?? '']?.status : undefined));
  const waiting = useWaitingChats().some((w) => view?.kind === 'session' && w.sessionId === view.ref.sessionId);
  const working = useIdx((s) => { const id = selectActiveSessionId(s); return id ? s.sessions[id]?.status === 'working' : false; });
  const askStop = useAskStop();
  const viewStore = useIdxStore();
  useShortcuts({
    'view.dockBack': () => void actions.dockBack(),
    // ticket 53: ⌘W in a pop-out closes the pop-out window (its view docks back; a chat keeps running).
    'close.focused': () => preload().closeThisWindow(),
    'composer.focus': () => actions.focusComposer(),
    'turn.stop': () => { const id = selectActiveSessionId(viewStore.getState()); if (working && id) askStop(id); },
  });
  const chatLoaded = useIdx((s) => view?.kind === 'session' && !!s.sessions[view.ref.sessionId ?? '']);
  const g = status ? glyphFor(status) : null;
  return (
    <div data-testid="view-window" data-view-kind={view?.kind} className="flex h-full flex-col bg-background text-foreground">
      <header role="banner" className="app-drag flex h-topbar shrink-0 items-center gap-2 border-b border-border pr-3">
        <div aria-hidden className="w-traffic-inset shrink-0" />
        {chatLoaded ? (
          // ticket 58: a chat's bar IS its session row (title, rename, model/mode, menu): the title shows once.
          <><h1 className="sr-only">{title}</h1><SessionHeader embedded /></>
        ) : (
          <>
            <PictureInPicture2 aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
            <h1 className="min-w-0 flex-1 truncate text-sm font-medium">{title}</h1>
          </>
        )}
        {g && waiting ? <span data-testid="view-attention"><StatusGlyph kind={g.kind} label={g.label} /></span> : null}
        <Tooltip label="Dock back to the project window" keys={keysFor('view.dockBack')}>
          <Button size="sm" variant="ghost" className="app-no-drag shrink-0" onClick={() => void actions.dockBack()}>
            <ArrowDownToLine aria-hidden />Dock back
          </Button>
        </Tooltip>
      </header>
      <main className="flex min-h-0 flex-1 flex-col">
        {view ? (
          <ErrorBoundary label="This view"><ViewBody view={view} /></ErrorBoundary>
        ) : (
          <div className="flex flex-1 items-start justify-start p-6">
            <EmptyState compact icon={PictureInPicture2} title="Opening…" />
          </div>
        )}
      </main>
      <ToastViewport />
    </div>
  );
}
