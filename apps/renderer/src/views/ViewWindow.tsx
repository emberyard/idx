import { RestartSheet } from '../shell/RestartSheet';
import { useWaitingChats } from '../store/useWaiting';
import { TrafficInset } from '../lib/useTrafficInset';
import { keysFor, PANEL_MENU, PANES, RENDERER } from '#config';
import { ArrowDownToLine, PictureInPicture2, X } from 'lucide-react';
import { lazy, Suspense, useEffect, useRef } from 'react';
import type { View } from '../host/rpc';
import { productName } from '../lib/productName';
import { markedWindowTitle } from '../lib/devMarker';
import { ChatView } from '../app/ChatView';
import { SessionHeader } from '../chat/SessionHeader';
import { ErrorBoundary } from '../app/ErrorBoundary';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { CommandPalette } from '../palette/CommandPalette';
import { LazyBrowserView, LazyDiffView, LazySettingsView, LazySlot, LazyTerminalView, preloadBrowserView, preloadTerminalView } from '../app/lazySurfaces';
import { FileView } from '../details/FileView';
import { ViewAskEngine } from '../attachments/viewAsk';
import { joinPath } from '../lib/fileUrl';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { loadAllSessions, loadMessages, loadSessions } from '../store/hydrate';
import { HomeMaster } from '../home/HomeMaster';
import { appMasterIdOf, masterIdOf } from '../master/masterId';
import { myViews, viewWindowTitle } from '../store/selectors';
import { PendingAllowWatch } from '../approval/PendingAllowWatch';
import { Button, EmptyState, IconButton, StatusGlyph, Tooltip, ToastViewport } from '../ui';
import { PhoneFindPrompt } from '../shell/PhoneFindPrompt';
import { glyphFor } from '../sidebar/status';

const LazyWorkTab = lazy(() => import('../info/WorkTab').then((m) => ({ default: m.WorkTab })));

/**
 * ticket 2067: a popped-out chat has no Details column, and the one line at the foot of its chat opens the Work list. It opens here, beside the
 * chat: the same `WorkTab`, never a second list.
 */
function ViewWork({ sessionId, projectId }: { sessionId: string; projectId: string }) {
  const actions = useActions();
  const asked = useIdx((s) => s.rightPanel.open && s.rightPanel.tab === 'info');
  if (!asked) return null;
  const name = PANEL_MENU.tabLabel.info;
  const close = () => { actions.closePanel(); actions.focusComposer(); };
  return (
    <aside aria-label={name} data-view-work style={{ width: PANES.detailsWidth }} className="flex min-h-0 max-w-[60%] shrink-0 flex-col border-l border-separator"
      onKeyDown={(e) => { if (e.key === 'Escape' && !e.defaultPrevented) { e.stopPropagation(); close(); } }}>
      <div className="flex h-group-header shrink-0 items-center justify-between gap-2 pr-2 pl-4">
        <h2 className="card-title min-w-0 truncate">{name}</h2>
        <Tooltip label={PANES.copy.close(name)}>
          <IconButton label={PANES.copy.close(name)} size="sm" variant="quiet" onClick={close}><X /></IconButton>
        </Tooltip>
      </div>
      <div className="min-h-0 flex-1 overflow-x-hidden overflow-y-auto overscroll-contain px-4 pb-4">
        <Suspense fallback={null}><LazyWorkTab sessionId={sessionId} projectId={projectId} /></Suspense>
      </div>
    </aside>
  );
}

/**
 * ticket 1587: a CEO / Team Lead window is a view by ROLE (`ref.master`, no chat id), so it can open before the first message. Once the chat
 * exists (`sid`) the window shows it; `projectId` is then the chat's own project (the CEO lives in a project of its own).
 */
function useViewRole(view: View | undefined): { role: 'app' | 'project' | null; sid: string | null; projectId: string | null } {
  const role = view && !view.ref.sessionId ? view.ref.master ?? null : null;
  const sid = useIdx((s) => (role === 'app' ? appMasterIdOf(s.sessions) : role === 'project' && view ? masterIdOf(s.sessions, view.projectId) : null));
  const projectId = useIdx((s) => (sid ? s.sessions[sid]?.projectId ?? null : null));
  return { role, sid, projectId };
}

/** The view this window shows, as a store "front" (project + session), so ChatView / Composer work unchanged. */
function useFrontView(view: View | undefined) {
  const store = useIdxStore();
  const client = useClient();
  const { role, sid, projectId: roleProject } = useViewRole(view);
  const frontProject = roleProject ?? view?.projectId;
  // ticket 1962: a file window keeps its chat only to ask it (`viewOwner`); it is not the chat in front, so chat keys never reach it.
  const frontSession = view?.kind === 'file' ? undefined : view?.ref.sessionId ?? sid ?? undefined;
  // ticket 86: re-asserted whenever the front drifts from the view (not only when the view changes), so nothing that
  // touches this window's front project (a window record echo, a reconnect) can leave the pop-out on Home.
  const drifted = useIdx((s) => !!view && (s.activeProjectId !== frontProject
    || (!!frontSession && s.activeSessionByProject[frontProject ?? ''] !== frontSession)));
  useEffect(() => {
    if (!view || !frontProject) return;
    const p = frontProject;
    const sessionId = frontSession;
    store.setState((s) => ({
      activeProjectId: p,
      windowProjectIds: [p],
      view: 'chat',
      ...(sessionId ? { activeSessionByProject: { ...s.activeSessionByProject, [p]: sessionId } } : {}),
      // A Team Lead with no chat yet is a draft: the first send makes it (`master.ensure`), as in the main window.
      ...(role === 'project' && !sessionId ? { masterPending: { projectId: p } } : {}),
    }));
    if (!store.getState().sessionsLoad[p]) void loadSessions(client, store, p);
    if (sessionId && !store.getState().messagesLoad[sessionId]) void loadMessages(client, store, sessionId);
  }, [view, drifted, store, client, frontProject, frontSession, role]);
  // A CEO made since this window was placed lives in a project this window has not read: ask the host who it is, then read the lists.
  useEffect(() => {
    if (role !== 'app' || sid) return;
    let alive = true;
    void client.call('master.get', { projectId: null }).then((r) => { if (alive && r.sessionId && !store.getState().sessions[r.sessionId]) void loadAllSessions(client, store); }, () => undefined);
    return () => { alive = false; };
  }, [role, sid, client, store]);
}

function ViewBody({ view }: { view: View }) {
  const { role, sid } = useViewRole(view);
  const cwd = useIdx((s) => s.projects[view.projectId]?.path ?? '');
  switch (view.kind) {
    case 'session':
      return role === 'app' && !sid ? <div className="flex min-h-0 flex-1 flex-col overflow-auto p-4"><HomeMaster /></div> : <ChatView />; // ticket 1587: a CEO with no chat yet shows its box
    case 'terminal':
      if (!view.ref.terminalId || !cwd) return null;
      void preloadTerminalView();
      return (
        <div className="relative flex min-h-0 flex-1 flex-col bg-well p-3">
          <LazySlot fill label="Loading terminal">
            <LazyTerminalView terminalId={view.ref.terminalId} visible
              open={{ projectId: view.projectId, cwd, ...RENDERER.terminalInitial, ...(view.ref.launch ? { launch: view.ref.launch, restore: true } : {}) }} />
          </LazySlot>
        </div>
      );
    case 'diff':
      return <div className="flex min-h-0 flex-1 flex-col"><LazySlot label="Loading changes"><LazyDiffView projectId={view.projectId} /></LazySlot></div>;
    case 'browser':
      if (!view.ref.tabId) return null;
      void preloadBrowserView();
      return <div className="flex min-h-0 flex-1 flex-col"><LazySlot label="Loading browser"><LazyBrowserView projectId={view.projectId} tabId={view.ref.tabId} /></LazySlot></div>;
    case 'file':
      return view.ref.path && cwd
        ? <div className="flex min-h-0 flex-1 flex-col overflow-auto"><FileView root={cwd} path={joinPath(cwd, view.ref.path)} /></div>
        : null;
  }
}

/**
 * ticket 7: a popped-out window: slim chrome — the title ("chat — project"), its own
 * attention dot, Dock back — and the one view, fully working (a chat keeps its composer and approvals; a terminal
 * is the real PTY). No strip, no sidebar, no panel. Closing the window docks the view back (main does it).
 */
export function ViewWindow() {
  // The first view placed in this window (Phase 1: one per window). A stable reference: the store's own object.
  const view = useIdx((s) => myViews(s)[0]);
  const actions = useActions();
  useFrontView(view);
  const roleSid = useViewRole(view).sid;
  const chatId = view?.ref.sessionId ?? roleSid ?? ''; // ticket 1587: a CEO / Team Lead window shows the chat of its role
  // Its view went away (archived, or docked from another window): nothing left to show, so the window goes too.
  const had = useRef(false);
  useEffect(() => {
    if (view) had.current = true;
    else if (had.current) void actions.dockBack();
  }, [view, actions]);
  const title = useIdx((s) => (view ? viewWindowTitle(s, view, productName()) : productName()));
  const shownTitle = markedWindowTitle(title);
  useEffect(() => { document.title = shownTitle; }, [shownTitle]);
  const status = useIdx((s) => (view?.kind === 'session' ? s.sessions[chatId]?.status : undefined));
  const lastError = useIdx((s) => (view?.kind === 'session' ? s.sessions[chatId]?.lastError : undefined));
  const waiting = useWaitingChats().some((w) => view?.kind === 'session' && w.sessionId === chatId);
  // The project window mounts these in Root. A pop-out renders ViewWindow only, so the same chords
  // (⌘K, ⌘N, ⌘,, ⌘0, ⌘B, and ⌘W which closes this window) have to live here. One mount: a second
  // useShortcuts would run every chord twice.
  useGlobalShortcuts();
  const chatLoaded = useIdx((s) => view?.kind === 'session' && !!s.sessions[chatId]);
  const chatProject = useIdx((s) => s.sessions[chatId]?.projectId ?? null);
  const showSettings = useIdx((s) => s.view === 'settings');
  const g = status ? glyphFor(status, true, lastError) : null;
  return (
    <div data-testid="view-window" data-view-kind={view?.kind} className="flex h-full flex-col bg-background text-foreground">
      <header role="banner" className="app-drag traffic-row flex shrink-0 items-center gap-2 border-b border-border pr-3">
        <TrafficInset />
        {chatLoaded ? (
          // ticket 58: a chat's bar IS its session row (title, rename, model/mode, menu): the title shows once.
          <><h1 className="sr-only">{title}</h1><SessionHeader embedded /></>
        ) : (
          <>
            <PictureInPicture2 aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
            <h1 className="min-w-0 flex-1 truncate header-title">{title}</h1>
          </>
        )}
        {g && waiting ? <span data-testid="view-attention"><StatusGlyph kind={g.kind} label={g.label} /></span> : null}
        <Tooltip label="Dock back to the project window" keys={keysFor('view.dockBack')}>
          <Button size="sm" variant="ghost" className="app-no-drag shrink-0" onClick={() => void actions.dockBack()}>
            <ArrowDownToLine aria-hidden />Dock back
          </Button>
        </Tooltip>
      </header>
      <div className="flex min-h-0 flex-1">
        <main className="flex min-h-0 min-w-0 flex-1 flex-col">
          {showSettings ? (
            <LazySlot label="Loading settings"><LazySettingsView /></LazySlot>
          ) : view ? (
            <ErrorBoundary label="This view"><ViewBody view={view} /></ErrorBoundary>
          ) : (
            <div className="flex flex-1 items-start justify-start p-6">
              <EmptyState compact icon={PictureInPicture2} title="Opening…" />
            </div>
          )}
        </main>
        {chatLoaded && chatProject && !showSettings ? <ViewWork sessionId={chatId} projectId={chatProject} /> : null}
      </div>
      <CommandPalette />
      <RestartSheet />
      <PendingAllowWatch />
      <ViewAskEngine />
      <PhoneFindPrompt />
      <ToastViewport />
    </div>
  );
}
