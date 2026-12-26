import { RestartSheet } from '../shell/RestartSheet';
import { showBrowserHere } from './browserShow';
import { HOST_WINDOW, OBSERVABILITY } from '#config';
import { LogViewer } from '../settings/LogViewer';
import { TrafficInset } from '../lib/useTrafficInset';
import { VimSettingsLoad } from '../composer/vimSettings';
import { UsageTimelineRecorder } from '../usage/UsageTimelineRecorder';
import { AutoParkEngine } from '../sidebar/AutoParkEngine';
import { PlugZap } from 'lucide-react';
import { YantraPickerHost } from '../yantra-import/YantraPicker';
import { CompareDialogHost } from '../compare/CompareDialog';
import { AttachDeliveryEngine } from '../attachments/AttachDeliveryEngine';
import { ViewAskEngine } from '../attachments/viewAsk';
import { SidebarFoldEngine } from '../sidebar/SidebarFoldEngine';
import { BackgroundEngines } from './BackgroundEngines';
import { AttachTargetDialog } from '../attachments/AttachTargetDialog';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import { preloadMarkdown } from '../chat/LazyMarkdown';
import { warmHighlighter } from '../chat/highlight';
import { REMOTE_HOST } from '@idx/protocol/config-remote-host';
import { createHostClient, type ReconnectingHostClient, untypedClient } from '../host/client';
import { bindHostClient, endpointOf, forgetHost, notifyHostSwitch, onHostSwitch, stickTo, stuckHost, useHostUi } from '../host/hostSession';
import { preload } from '../host/preload';
import { openPane } from '../panes/paneLayout';
import { paneKey, usePaneStore } from '../panes/paneStore';
import type { HostClient } from '../host/rpc';
import { PastChatViewer } from '../recall/PastChatViewer';
import { ArchivedChat } from '../browse/ArchivedChat';
import { CommandPalette } from '../palette/CommandPalette';
import { RememberDialog } from '../memory/RememberDialog';
import { ShortcutsGuide } from '../keys/ShortcutsGuide';
import { StopChatDialogs } from '../chat/stopChat';
import { SnoozePicker } from '../chat/SnoozePicker';
import { ForkToCli } from '../chat/ForkToCli';
import { RetryAsk } from '../chat/RetryAsk';
import { CloseProjectDialog, MoveProjectDialog } from '../shell/closeProjectConfirm';
/**
 * The window keeps its drag strip and traffic-light inset. The service failure fills the rest with one next step, tries again by itself
 * (a visible countdown, "Try again" now), offers the logs (ticket 1419: readable here, main reads them, never a folder in Finder), and lists the chats this window last saw so the work is still in sight.
 */
function HostDown({ detail, trying, onRetry }: { detail: string | null; trying: boolean; onRetry: () => void }) {
  const [left, setLeft] = useState<number>(HOST_WINDOW.retryEverySec);
  const [logsOpen, setLogsOpen] = useState(false);
  const retryRef = useRef(onRetry);
  retryRef.current = onRetry;
  useEffect(() => {
    if (trying) return;
    setLeft(HOST_WINDOW.retryEverySec);
    const id = setInterval(() => {
      setLeft((n) => {
        if (n > 1) return n - 1;
        retryRef.current();
        return HOST_WINDOW.retryEverySec;
      });
    }, HOST_WINDOW.tickMs);
    return () => clearInterval(id);
  }, [trying]);
  const known = useRef(readLastKnownChats()).current;
  const detailRef = useRef(detail);
  if (detail) detailRef.current = detail;
  return (
    <div data-testid="host-down" className="flex h-full min-h-0 flex-col bg-background">
      <div className="app-drag traffic-row flex shrink-0 items-center border-b border-border">
        <TrafficInset />
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center gap-6 overflow-y-auto px-6 py-6">
        <EmptyState centered icon={PlugZap} title={HOST_WINDOW.title} description={HOST_WINDOW.what}
          action={<div className="flex flex-col items-center gap-2">
            <div className="flex items-center gap-2">
              <Button variant="primary" onClick={onRetry} disabled={trying}>{HOST_WINDOW.retry}</Button>
              <Button variant="secondary" aria-expanded={logsOpen} data-testid="host-down-show-logs" onClick={() => setLogsOpen((o) => !o)}>{logsOpen ? OBSERVABILITY.viewer.copy.hide : HOST_WINDOW.showLogs}</Button>
            </div>
            <p role="status" data-host-down-countdown className="text-meta text-muted-foreground tabular-nums">{trying ? HOST_WINDOW.trying : HOST_WINDOW.nextTry(left)}</p>
            {detailRef.current ? <Fold label={HOST_WINDOW.showDetails} data-host-down-details><p className="max-w-prose text-meta text-muted-foreground [overflow-wrap:anywhere]">{detailRef.current}</p></Fold> : null}
          </div>} />
        {logsOpen ? <section aria-label={OBSERVABILITY.viewer.copy.title} data-host-down-logs className="w-full max-w-5xl"><LogViewer /></section> : null}
        {known.length > 0 ? (
          <section aria-label={HOST_WINDOW.lastKnown.title} data-host-down-chats className="w-full max-w-md">
            <h2 className="group-label text-muted-foreground">{HOST_WINDOW.lastKnown.title} <span className="opacity-70">· {HOST_WINDOW.lastKnown.note}</span></h2>
            <ul className="mt-1 divide-y divide-border rounded-lg border border-border">
              {known.map((c) => (
                <li key={c.id} className="flex min-w-0 items-center gap-2 px-3 py-1.5 text-sm text-muted-foreground">
                  <Truncate text={c.title} className="flex-1" />
                  {c.project ? <Truncate text={c.project} className="max-w-[40%] shrink-0 type-meta" /> : null}
                </li>
              ))}
            </ul>
          </section>
        ) : null}
      </div>
    </div>
  );
}

/** ticket 1926: a window set to another machine, with that machine off: never a "Starting" that does not end. */
function HostUnreachable({ label, onRetry, onThisMac }: { label: string; onRetry: () => void; onThisMac: () => void }) {
  return (
    <div data-testid="host-unreachable" className="flex h-full min-h-0 flex-col bg-background">
      <div className="app-drag traffic-row flex shrink-0 items-center border-b border-border">
        <TrafficInset />
      </div>
      <div className="flex min-h-0 flex-1 flex-col items-center justify-center px-6 py-6">
        <EmptyState centered icon={PlugZap} title={REMOTE_HOST.copy.unreachableTitle(label)} description={REMOTE_HOST.copy.unreachable}
          action={<div className="flex items-center gap-2">
            <Button variant="primary" onClick={onRetry}>{REMOTE_HOST.copy.tryAgain}</Button>
            <Button variant="secondary" onClick={onThisMac}>{REMOTE_HOST.copy.useThisMac}</Button>
          </div>} />
      </div>
    </div>
  );
}

/** Stays on screen from the first failure until the service answers, so the retry countdown is not reset by the brief "Starting" state of each attempt. */
function useHostDown(status: string): { show: boolean; trying: boolean } {
  const [seen, setSeen] = useState(false);
  useEffect(() => { if (status === 'error') setSeen(true); else if (status === 'ready') setSeen(false); }, [status]);
  return { show: status === 'error' || (seen && status !== 'ready'), trying: status !== 'error' };
}

const ActivityPage = lazy(activityChunk.page((m) => m.ActivityPage));
const MemoryPage = lazy(memoryChunk.page((m) => m.MemoryPage));
const RunningOnMac = lazy(runningChunk.page((m) => m.RunningOnMac));
const ScheduledPage = lazy(scheduledChunk.page((m) => m.ScheduledPage));
import { useIdleArchiveNotice } from '../archive/useIdleArchiveNotice';
const OutputsPage = lazy(outputsChunk.page((m) => m.OutputsPage));
const TilesView = lazy(tilesChunk.page((m) => m.TilesView));
import { ProjectsPage } from '../projects/ProjectsPage';
import { InboxPage } from '../inbox/InboxPage';
import { DetailsView } from '../details/DetailsView';
import { ChatInfoView } from '../info/ChatInfoView';
import { FilesView } from '../panel/FilesView';
import { DetailsColumn, PanesFollowChat, RightPanel } from '../panel/RightPanel';
import { PaneViewsContext, type PaneViews } from '../panes/paneViews';
import { AppShell, useShell } from '../shell/AppShell';
import { cn } from '../lib/cn';
import { TopBar } from '../shell/TopBar';
import { WindowDrop } from '../shell/WindowDrop';
import { Sidebar } from '../sidebar/Sidebar';
import { IdxProvider, useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { hydrate, loadSessions } from '../store/hydrate';
import { acceptWindowPush, adoptFromMain } from '../store/adoptEcho';
import { adoptWindowState } from '../store/reduce';
import { projectLabel, windowTitle } from '../store/selectors';
import { markedWindowTitle } from '../lib/devMarker';
import { useNeedsYouSurfaces } from './useNeedsYouSurfaces';
import { useMarkSeen } from './useMarkSeen';
import { useReviewHold } from '../work/useReviewHold';
import { createLazyRegistry, TerminalCopyKeys, TerminalRegistryProvider } from '../terminal';
import { modeForProject } from '../store/modes';
import { FocusReporter } from '../settings/ApprovalSettings';
import { FirstRunSetup } from '../setup/FirstRunSetup';
import { DriftBanner, PermissionsIntro, PermissionsWatcher } from '../settings/Permissions';
import { CloseManyDialog } from '../openNow/closeMany';
import { BgAgentsDialog } from '../bgagents/BgAgentsDialog';
import { ProjectTrustDialog, TrustEffects } from '../settings/TrustSettings';
import { createIdxStore, type IdxStore } from '../store/store';
import { usePrefs } from '../theme/prefs';
import { useBrowserPrefsSync } from '../settings/BrowserSettings';
import { PendingAllowWatch } from '../approval/PendingAllowWatch';
import { Button, EmptyState, Fold, ToastViewport } from '../ui';
import { Truncate } from '../ui/Truncate';
import { readLastKnownChats, useLastKnownChatsSnapshot } from './lastKnownChats';
import { BootSkeleton, BootVeil } from '../shell/BootSkeleton';
import { SignalsNotice } from '../shell/SignalsNotice';
import { ChatChangedSetting } from '../settings/ChatChangedSetting';
import { PhoneFindPrompt } from '../shell/PhoneFindPrompt';
import { WhatsNewCard } from '../shell/WhatsNew';
import { ChatColumns } from './ChatColumns';
import { StartedElsewhere } from '../shell/StartedElsewhere';
import { Lessons } from '../lessons/Lessons';
import { UnlockPrompt } from '../shell/WindowLock';
import { WorktreeDialogs } from '../chat/WorktreeDialogs';
import { ErrorBoundary } from './ErrorBoundary';
import { RecoveryScreen } from '../startfailure/RecoveryScreen';
import type { RecoveryReport } from '@idx/protocol/config-db-safety';
import { useTruncationTitles } from '../lib/useTruncationTitles';
import { hasChatPanel, shownView } from './chatSurface';
import { MasterWorkPanel } from '../master/MasterWorkPanel';
import { AppMasterWorkPanel } from '../master/AppMasterWorkPanel';
import { useMasterHere } from '../master/useMaster';
import { useGlobalShortcuts } from './useGlobalShortcuts';
import { EngineWatch } from './EngineLine';
import { productName } from '../lib/productName';

import { LinkBridge, LinkChooser } from '../links/LinkChooser';
import { setHoveredTerminalLink, openTerminalLink, TerminalLinkMenu, TerminalLinkTip, TerminalFileLinkHost, terminalFileLinks } from '../links/TerminalLinks';
import { DevTestHook } from './DevTestHook';
import { runShortcut, shortcutForKey, shortcutForMenuCommand, type ShortcutId } from '../keys/shortcuts';
import { useDisplaySize } from '../display/useDisplaySize';
import { LookRoot } from '../look/look';
import { ViewWindow } from '../views/ViewWindow';
import { useObservability } from '../obs/useObservability';
import { ReportIssueDialog } from '../obs/ReportIssueDialog';
import { activityChunk, allChatsChunk, memoryChunk, outputsChunk, preloadRest, runningChunk, scheduledChunk, tilesChunk, LazyAllChatsPage, LazyBrowserView, LazyDiffView, LazySettingsShell, LazySettingsSidebar, LazySlot, LazyTerminalDrawer, LazyTerminalPanel, preloadBrowserView, settingsChunk } from './lazySurfaces';
import { LazyFallback } from '../ui/LazyFallback';
import { CloneDialog } from '../shell/CloneDialog';
import { HostsDialog } from '../shell/HostsDialog';
import { keepWalk, landOn } from '../work/review';

function useHydration() {
  const client = useClient();
  const store = useIdxStore();
  const [nonce, setNonce] = useState(0);
  useTruncationTitles();
  useEffect(() => {
    let cancelled = false;
    let off: () => void = () => {};
    void hydrate(client, store).then((f) => { if (cancelled) f(); else off = f; });
    return () => { cancelled = true; off(); };
  }, [client, store, nonce]);
  useEffect(() => onHostSwitch(() => {
    forgetHost(store);
    setNonce((n) => n + 1);
  }), [store]);
  return () => setNonce((n) => n + 1);
}

/** Desktop → renderer signals that are not keyboard shortcuts (notification clicks, window moves). */
function useDesktopSignals() {
  const actions = useActions();
  const client = useClient();
  const store = useIdxStore();
  useEffect(() => {
    const offFocus = preload().onFocusSession(({ projectId, sessionId }) => {
      // ticket 1936: an unread finished reply opened from a notification, the Dock or the menu bar lands at its start. No review walk:
      // that starts only from the Inbox (ticket 1931).
      // ticket 1960: it keeps the walk's count and the results put off with Skip.
      if (store.getState().attention.some((a) => a.sessionId === sessionId && a.kind === 'done' && !a.seen)) { keepWalk(sessionId); landOn(sessionId); }
      void actions.openProject(projectId);
      actions.selectSession(projectId, sessionId);
    });
    // Main moved a project in/out of this window (drag, "Move to window") or restored it.
    const offWindow = preload().onWindowState((w) => {
      if (!acceptWindowPush(w)) return; // ticket 731: an older state arriving late (see store/adoptEcho.ts)
      adoptFromMain(() => store.setState(adoptWindowState(store.getState(), w)));
      for (const id of w.projectIds) if (!store.getState().sessionsLoad[id]) void loadSessions(client, store, id);
    });
    // ticket 7: a popped-out view came home to this window: bring its session / tab forward.
    const offDocked = preload().views.onDocked((v) => { void actions.adoptDockedView(v); });
    // ticket 104: "New chat in this project" from another window: the chat starts here, composer focused.
    const offNewChat = preload().onNewChatIn(({ projectId }) => { void actions.startNewChatHere(projectId); });
    // ticket 1948: only a link the person clicked in a viewed file asks for this; an agent driving the browser never opens the panel.
    const offBrowser = preload().onBrowserShow(({ projectId }) => {
      if (!showBrowserHere(store.getState().activeProjectId, projectId)) return;
      const key = paneKey(store.getState());
      if (key) usePaneStore.getState().set(key, openPane(usePaneStore.getState().get(key), 'browser', { cols: 1, rows: 1 }));
      actions.openPanel('browser');
    });
    // ticket 165: a move or Bring Here targeted this locked window; and the lock map follows the windows.
    const offUnlock = preload().onUnlockPrompt(({ projectId }) => { actions.askUnlock(projectId); });
    void actions.refreshWindowLocks().catch(() => {});
    return () => { offFocus(); offWindow(); offDocked(); offNewChat(); offBrowser(); offUnlock(); };
  }, [actions, client, store]);
}

/** ticket 7: a popped-out window: hydrates like any window, then shows its one view with slim chrome. */
function ViewRoot() {
  const retry = useHydration();
  const boot = useIdx((s) => s.boot);
  const down = useHostDown(boot.status);
  if (down.show) return <HostDown detail={boot.status === 'error' ? (boot.detail ?? boot.error) : null} trying={down.trying} onRetry={retry} />;
  if (boot.status !== 'ready') return <div role="status" aria-label={`Starting ${productName()}`} className="app-drag h-full bg-background" />;
  return <ViewWindow />;
}

/** A key or menu command pressed while the window was still "Starting…". */
type Queued = { id: ShortcutId; index?: number };

/** ticket 2036: Settings puts its section list in the docked sidebar's place; the sidebar stays mounted under it, so its scroll and folds keep. */
function SidebarOrSettings() {
  const settings = useIdx((s) => s.view === 'settings');
  const { wide } = useShell();
  const covered = settings && wide;
  return (
    <div className="relative flex min-h-0 min-w-0 flex-1">
      <div className={cn('flex min-h-0 min-w-0 flex-1', covered && 'invisible')} inert={covered ? true : undefined}><Sidebar /></div>
      {settings && wide ? <Suspense fallback={null}><LazySettingsSidebar /></Suspense> : null}
    </div>
  );
}

function Root({ queued }: { queued?: Queued[] | undefined }) {
  const retry = useHydration();
  useGlobalShortcuts();
  useDesktopSignals();
  useObservability();
  useIdleArchiveNotice();
  useMarkSeen();
  useReviewHold(); // ticket 1903: the finished result in front stays in To review while it is in front
  useLastKnownChatsSnapshot();
  // the native title names the chat and project, so the Window menu and ⌘` can tell windows apart.
  useNeedsYouSurfaces(); // ticket 636: the Dock badge
  const title = useIdx((s) => windowTitle(s, productName()));
  const shownTitle = markedWindowTitle(title);
  useEffect(() => { document.title = shownTitle; }, [shownTitle]);
  // Polish A: fetch the markdown chunk early, so no transcript ever renders through its fallback…
  const boot = useIdx((s) => s.boot);
  const down = useHostDown(boot.status);
  // …once the window is usable and the main thread is idle, so it never competes with startup.
  useEffect(() => {
    if (boot.status !== 'ready') return;
    const ric = window.requestIdleCallback ?? ((cb: () => void) => window.setTimeout(cb, 0));
    // ticket 1349: then, one idle turn at a time, the Settings and All chats chunks: their first open took ~330 ms (measured; every later open
    // ~25 ms). A preloaded page then opens without suspending (lazySurfaces `preloadable`).
    // Tests skip the two pages (the real modules are heavy and no test opens them through this path).
    const pages = (): void => { if (import.meta.env.MODE === 'test') return; void settingsChunk.preload().then(() => ric(() => { void allChatsChunk.preload().then(() => preloadRest(ric)); })); };
    ric(() => { void preloadMarkdown().then(() => { ric(pages); if (import.meta.env.MODE !== 'test') void warmHighlighter(ric).catch(() => undefined); }); });
  }, [boot.status]);
  // The browser chunk starts in the same turn the panel is told to open, before this render mounts the lazy view.
  const store = useIdxStore();
  useEffect(() => {
    const arm = (open: boolean, tab: string) => { if (open && tab === 'browser') void preloadBrowserView(); };
    arm(store.getState().rightPanel.open, store.getState().rightPanel.tab);
    return store.subscribe((s, prev) => {
      if (s.rightPanel.open === prev.rightPanel.open && s.rightPanel.tab === prev.rightPanel.tab) return;
      arm(s.rightPanel.open, s.rightPanel.tab);
    });
  }, [store]);
  // Replay what was pressed during "Starting…" (e.g. ⌘⇧H), in order, once the window has hydrated.
  useEffect(() => {
    if (boot.status !== 'ready' || !queued || queued.length === 0) return;
    for (const q of queued.splice(0)) runShortcut(q.id, q.index);
  }, [boot.status, queued]);
  const remoteHost = useHostUi((s) => s.remote);
  const connection = useIdx((s) => s.connection);
  const hostClient = useClient();
  const view = useIdx((s) => s.view);
  const projectId = useIdx((s) => s.activeProjectId);
  const windowsKey = useIdx((s) => Object.keys(s.openByWindow).sort().join(','));
  const lockActions = useActions();
  useEffect(() => { void lockActions.refreshWindowLocks().catch(() => {}); }, [windowsKey, lockActions]);
  useBrowserPrefsSync(); // ticket 527
  // ticket 1165: under LAYOUT.settingsTopNavBelow the Settings list is a Select at the top of the page, so the sidebar slot stays empty.
  const settingsReturn = useIdx((s) => s.settingsReturn);
  const shown = shownView(view, settingsReturn);
  const drawerOpen = useIdx((s) => s.drawer.open);
  const masterHere = useMasterHere(); // ticket 1587: a master chat (or its draft) has the Work column beside it

  if (boot.status === 'idle' || boot.status === 'loading') {
    return (
      <BootSkeleton label={remoteHost ? REMOTE_HOST.copy.catchingUp : `Starting ${productName()}`} />
    );
  }
  if (down.show) return <HostDown detail={boot.status === 'error' ? (boot.detail ?? boot.error) : null} trying={down.trying} onRetry={retry} />;
  return (
    <>
      <BootVeil />
      <UsageTimelineRecorder />
      <PanesFollowChat />
      <PaneViewsContext.Provider value={paneViews}>
      <AppShell
        topBar={<TopBar />}
        sidebar={<SidebarOrSettings />}
        main={<>{shown === 'projects' ? <ProjectsPage /> : shown === 'home' ? <InboxPage /> : shown === 'chats' ? <Suspense fallback={<LazyFallback />}><LazyAllChatsPage /></Suspense> : shown === 'activity' ? <Suspense fallback={<LazyFallback />}><ActivityPage /></Suspense> : shown === 'memory' ? <Suspense fallback={<LazyFallback />}><MemoryPage /></Suspense> : shown === 'scheduled' ? <Suspense fallback={<LazyFallback />}><ScheduledPage /></Suspense> : shown === 'running' ? <Suspense fallback={<LazyFallback />}><RunningOnMac /></Suspense> : shown === 'outputs' ? <Suspense fallback={<LazyFallback />}><OutputsPage /></Suspense> : shown === 'tiles' ? <Suspense fallback={<LazyFallback />}><TilesView /></Suspense> : <><ChatColumns />{drawerOpen ? <LazySlot label="Loading terminal"><LazyTerminalDrawer /></LazySlot> : null}</>}</>}
        overlay={view === 'settings' ? <LazySlot label="Loading settings"><LazySettingsShell /></LazySlot> : null}
        // A page that is not a chat (Activity, Home, Projects, All chats, Archive…) has no panel or Details column; the stored open/closed state and tab are untouched, so they are back with the chat.
        panel={projectId && hasChatPanel(shown) && view !== 'settings' ? (
          <ErrorBoundary label="This panel">
            <RightPanel views={paneViews(projectId)} />
          </ErrorBoundary>
        ) : null}
        side={projectId && masterHere.master && shown === 'chat' && view !== 'settings' ? <ErrorBoundary label="The work list">{masterHere.all ? <AppMasterWorkPanel /> : <MasterWorkPanel projectId={projectId} />}</ErrorBoundary> : null}
        details={projectId && hasChatPanel(shown) && view !== 'settings' ? (
          <ErrorBoundary label="Details">
            <DetailsColumn views={paneViews(projectId)} />
          </ErrorBoundary>
        ) : null}
      />
      </PaneViewsContext.Provider>
      <EngineWatch client={hostClient} connection={connection} />
      <CommandPalette />
      <RestartSheet />
      <RememberDialog />
      <PastChatViewer />
      <ArchivedChat />
      <StartedElsewhere />
      <Lessons />
      <UnlockPrompt />
      <ReportIssueDialog />
      <ShortcutsGuide />
      <StopChatDialogs />
      <SnoozePicker />
      <ForkToCli />
      <RetryAsk />
      <CloseProjectDialog />
      <MoveProjectDialog />
      <YantraPickerHost />
      <CompareDialogHost />
      <AttachTargetDialog />
      <AttachDeliveryEngine />
      <ViewAskEngine />
      <SidebarFoldEngine />
      <BackgroundEngines />
      <ProjectTrustDialog />
      <BgAgentsDialog />
      <CloseManyDialog />
      <PermissionsWatcher />
      <FirstRunSetup />
      <PermissionsIntro />
      <DriftBanner />
      <TrustEffects />
      <FocusReporter />
      <PendingAllowWatch />
      <ToastViewport />
      <ChatChangedSetting />
      <WorktreeDialogs />
      <WhatsNewCard />
      <SignalsNotice />
      {/* ticket 1356: a phone on this Wi-Fi asks to pair; shown over any page until answered, expired or gone. */}
      <PhoneFindPrompt />
      <LinkBridge />
      <LinkChooser />
      <TerminalLinkMenu />
      <TerminalLinkTip />
      <HostsDialog />
      <CloneDialog />
    </>
  );
}

type Endpoint = { port: number; token: string | null; address?: string };
/** A host client that may follow a restarted host (the real one does; test fakes need not). */
type Connect = (ep: Endpoint) => HostClient & Partial<Pick<ReconnectingHostClient, 'setEndpoint'>>;
const defaultConnect: Connect = (ep) => createHostClient(ep);

/**
 * The first window opens while the host boots. Until the endpoint arrives it shows a token-styled
 * "Starting…" frame (same shape as the boot skeleton, draggable top bar); then it connects and hydrates.
 */
function Starting({ queue }: { queue: Queued[] }) {
  // Nothing is mounted to handle keys or menu commands yet: queue app shortcuts instead of dropping them.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const hit = shortcutForKey(e);
      if (!hit) return;
      e.preventDefault();
      queue.push(hit);
    };
    window.addEventListener('keydown', onKey, true);
    const offMenu = preload().onMenuCommand((c) => { const hit = shortcutForMenuCommand(c); if (hit) queue.push(hit); });
    return () => { window.removeEventListener('keydown', onKey, true); offMenu(); };
  }, [queue]);
  return (
    <BootSkeleton label={`Starting ${productName()}`} drag>
      {/* ticket 942: the placeholder is still; only the words say it is working. */}
      <p className="text-sm text-muted-foreground">Starting {productName()}…</p>
    </BootSkeleton>
  );
}

function Connected({ endpoint, connect, store: injectedStore, queued }: { endpoint: Endpoint; connect: Connect; store?: IdxStore | undefined; queued: Queued[] }) {
  const [client] = useState<HostClient>(() => {
    const c = connect(endpoint);
    let last = endpoint;
    // A host restart moves the endpoint; the wake-up for an early window repeats the current one (ignored).
    // A local restart must not pull a window off the machine it chose.
    preload().onHost((h) => {
      const stuck = stuckHost();
      const hostsApi = preload().hosts;
      if (stuck && h.hostId !== stuck && hostsApi) {
        void hostsApi.use(stuck);
        return;
      }
      const next = endpointOf(h);
      const prev = useHostUi.getState();
      const remote = h.remote === true;
      const hostId = remote ? (h.hostId ?? null) : null;
      const changed = remote !== prev.remote || hostId !== prev.hostId;
      if (h.label || h.remote !== undefined || h.hostId !== undefined) {
        useHostUi.getState().apply({ label: h.label ?? (remote ? prev.label : REMOTE_HOST.copy.thisMac), remote, hostId });
      }
      if (changed && (prev.hostId !== null || remote)) notifyHostSwitch();
      if (next.port === last.port && next.token === last.token && next.address === last.address) return;
      last = next;
      c.setEndpoint?.(next.port, next.token, next.address);
    });
    return c;
  });
  useEffect(() => { bindHostClient(() => client); }, [client]);
  return <Wired client={client} store={injectedStore} queued={queued} />;
}

function Wired({ client, store: injectedStore, queued }: { client: HostClient; store?: IdxStore | undefined; queued?: Queued[] | undefined }) {
  // ticket 115: dropped files and a pasted image become paths in the terminal; ⌘-click opens a link in the default browser.
  const [terminals] = useState(() => createLazyRegistry(untypedClient(client), {
    files: { pathForFile: (f) => preload().pathForFile(f), saveClipboardImage: () => preload().saveClipboardImage() },
    openLink: openTerminalLink,
    onLinkHover: setHoveredTerminalLink,
    scrollback: () => usePrefs.getState().terminalScrollback,
    fileLinks: terminalFileLinks,
    copyOnSelect: { enabled: () => usePrefs.getState().terminalCopyOnSelect, copy: (t) => { void navigator.clipboard.writeText(t).catch(() => {}); } },
    fontStep: () => usePrefs.getState().terminalFontStep,
  }));
  // ticket 320: Terminal text bigger / smaller: every terminal restyles at once.
  useEffect(() => usePrefs.subscribe((s, p) => { if (s.terminalFontStep !== p.terminalFontStep) terminals.restyle(); }), [terminals]);
  const [store] = useState(() => injectedStore ?? createIdxStore(preload().windowId, {
    windowKind: preload().windowKind ?? 'project',
    draft: { model: null, mode: modeForProject(null), profileId: usePrefs.getState().defaultProfileId },
  }));
  return (
    <IdxProvider store={store} client={client}>
      <TerminalRegistryProvider registry={terminals}>
        <DevTestHook />
        <VimSettingsLoad />
        <LookRoot />
        <AutoParkEngine />
        <WindowDrop />
        <TerminalCopyKeys />
        <TerminalFileLinkHost />
        <div data-testid="app-root" className="h-full">
          {store.getState().windowKind === 'view' ? <ViewRoot /> : <Root queued={queued} />}
        </div>
      </TerminalRegistryProvider>
    </IdxProvider>
  );
}

/** ticket 1273: the panes' views for a project (the window panel and every chat group draw from here). */
const paneViews: PaneViews = (projectId) => ({
  files: <FilesView projectId={projectId} />,
  browser: <LazySlot label="Loading browser"><LazyBrowserView projectId={projectId} /></LazySlot>,
  reports: <LazySlot label="Loading reports"><LazyBrowserView projectId={projectId} kind="reports" /></LazySlot>,
  diff: <LazySlot label="Loading changes"><LazyDiffView projectId={projectId} /></LazySlot>,
  terminal: <LazySlot label="Loading terminal"><LazyTerminalPanel projectId={projectId} /></LazySlot>,
  details: <DetailsView projectId={projectId} />,
  work: <MasterWorkPanel projectId={projectId} fill />, // ticket 1587: the work list as a tab, shown only where the Work column does not fit
  info: <ChatInfoView />,
});

export function App({ client, store, connect = defaultConnect }: { client?: HostClient; store?: IdxStore; connect?: Connect } = {}) {
  useDisplaySize(); // ticket 211: Display size: the window's page zoom, from Settings (every window kind, even while it starts)
  const [queued] = useState<Queued[]>(() => []);
  const hostsApi = !client && preload().hosts ? preload().hosts : null;
  const [endpoint, setEndpoint] = useState<Endpoint | null>(() =>
    client || preload().hostReady === false || hostsApi ? null : { port: preload().hostPort, token: preload().hostToken });
  useEffect(() => {
    if (client || endpoint || hostsApi) return undefined;
    return preload().onHost((h) => setEndpoint(endpointOf(h)));
  }, [client, endpoint, hostsApi]);
  // ticket 1926: the machine this window is set to could not be reached: say so, with a way on.
  const [unreachable, setUnreachable] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0);
  const useThisMac = (): void => {
    void hostsApi?.use(null).then((choice) => {
      stickTo(null);
      useHostUi.getState().apply({ label: choice.label, remote: false, hostId: null });
      setUnreachable(null);
      setEndpoint(endpointOf(choice));
    }, () => undefined); // this Mac's service is not up either: the button stays
  };
  useEffect(() => {
    if (client || !hostsApi || endpoint) return undefined;
    let cancelled = false;
    let off = (): void => {};
    void (async () => {
      const cur = await hostsApi.current().catch(() => ({ hostId: null, label: REMOTE_HOST.copy.thisMac, remote: false }));
      if (cancelled) return;
      if (cur.remote && cur.hostId) {
        stickTo(cur.hostId);
        const choice = await hostsApi.use(cur.hostId).catch(() => null);
        if (cancelled) return;
        if (!choice) { setUnreachable(cur.label); return; }
        useHostUi.getState().apply({ label: choice.label, remote: choice.remote, hostId: choice.hostId });
        setEndpoint(endpointOf(choice));
        return;
      }
      if (preload().hostReady === false) {
        off = preload().onHost((h) => { if (!cancelled) setEndpoint(endpointOf(h)); off(); });
        return;
      }
      setEndpoint({ port: preload().hostPort, token: preload().hostToken });
    })();
    return () => { cancelled = true; off(); };
  }, [client, endpoint, hostsApi, attempt]);
  // ticket 549: the host refused idx.db (damaged, empty, newer…): the Recovery screen replaces everything until the person has acted.
  const [recovery, setRecovery] = useState<RecoveryReport | null>(() => (client ? null : preload().recovery.current));
  useEffect(() => (client ? undefined : preload().recovery.onChange(setRecovery)), [client]);
  if (recovery) return <RecoveryScreen report={recovery} />;
  if (client) return <Wired client={client} store={store} />;
  if (!endpoint && unreachable !== null) return <HostUnreachable label={unreachable} onRetry={() => { setUnreachable(null); setAttempt((n) => n + 1); }} onThisMac={useThisMac} />;
  if (!endpoint) return <Starting queue={queued} />;
  return <Connected endpoint={endpoint} connect={connect} store={store} queued={queued} />;
}
