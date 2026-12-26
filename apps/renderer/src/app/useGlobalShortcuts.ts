import { TAB_OF_VIEW } from '../panes/filesViews';
import { filesViewOf, paneKey } from '../panes/paneStore';
import { useEffect, useRef } from 'react';
import { useSwitcher } from '../composer/switcher/ModelSwitcher';
import { nextRecent, recentOrder, touchMru } from '../lib/recentCycle';
import { openReport } from '../obs/obs';
import { hitShortcut, useShortcuts } from '../keys/shortcuts';
import { useAskStop, useRequestStop } from '../composer/useRequestStop';
import { useActions, useIdxStore } from '../store/context';
import { ABOUT, CHAT_ACTIONS, CHAT_STOP, DATA_REMOVAL, DOCK_MENU, PANEL_MENU, PROJECT_MENU, LAYOUT, RENDERER, OBSERVABILITY, UPDATE_RESTART_SHEET, WHATS_NEW } from '#config';
import { VIEW_WINDOW } from '@idx/protocol/config-desktop';
import { placeTargets, runProjectRow } from '../shell/placeMenu';
import { useClosingHelp } from '../chat/stopChat';
import { openWhatsNew } from '../shell/WhatsNew';
import { requestRestart } from '../shell/restartSheetState';
import { openYantraPicker } from '../yantra-import/YantraPicker';
import { preload } from '../host/preload';
import { adjacentStop, walkOrder } from '../sidebar/chatOrder';
import { clamp, defaultPanelWidth, panelBounds, panePlacement, sidebarBounds, sidebarWidthFor } from '../shell/layout';
import { waitingCount } from '../store/needsYou';
import { myViews, selectActiveSessionId, stripOrder } from '../store/selectors';
import { useOverlayStore } from '../ui/overlay';
import { focusedArea, focusedKind, notePane, paneKindOf, paneOf } from '../store/closeFocused';
import { closeAllInFocusedStrip } from '../ui/tabClose';
import { resetDisplaySize, stepDisplaySize } from '../display/useDisplaySize';
import { openShortcutsGuide } from '../keys/guideStore';
import { moveInList, reorderTargetNow } from '../sidebar/reorder';
import { shownStripOrder } from '../sidebar/projectOrder';
import { setHintAttentionProbe } from '../keys/hints';
import type { ShortcutGuideGroup } from '#config';
import type { IdxState } from '../store/store';
import { readingNow, readingState } from '../store/reading';
import { buildChatActions, chatFacts } from '../chat/chatActions';
import { useChatActionOps } from '../chat/useChatActionOps';
import { toast } from '../ui';
import { TILES } from '@idx/protocol/config-tiles';
import { runTileCommand } from '../store/tiles';
import { usePanelPopOut } from '../panel/panelPopOut';
import { useHistoryStep } from '../chat/useHistoryNav';
import { hasChatPanel, shownView } from './chatSurface';
import { focusMainSoon, focusWaitingCardSoon, stepRegion } from './regions';
import { jumpSidebarSection } from '../sidebar/sectionJump';
import { noteCommandPress } from '../ui/focusPolicy';

/**
 * ticket 53 / ticket 633: the area ⌘W and ⌘T act on: the focused element's, else the last area focused or clicked (a click on
 * plain text focuses nothing; a closed tab drops focus to <body> but its area keeps the key).
 */
export function focusedPaneNow(): ReturnType<typeof paneOf> {
  return focusedArea(document.activeElement);
}
/** The panel group ⌘W and ⌘T act on (see `focusedKind`); null outside the panel. */
export function focusedKindNow(): ReturnType<typeof focusedKind> {
  return focusedKind(document.activeElement);
}

/** ticket 633: the project tab that has keyboard focus in the strip, if any (⌘W there closes that tab). */
const stripTabNow = (): string | null =>
  document.activeElement instanceof HTMLElement ? document.activeElement.closest<HTMLElement>('[data-strip-tab]')?.dataset.stripTab ?? null : null;

/** ticket 167: the guide lists first the keys of the area you are in: the terminal drawer, the right panel's tab, else the chat. */
export function focusGroupNow(st: Pick<IdxState, 'rightPanel'>): ShortcutGuideGroup {
  const pane = focusedPaneNow();
  if (pane === 'drawer') return 'terminal';
  const tab = pane === 'panel' ? focusedKindNow() ?? st.rightPanel.tab : null;
  if (pane === 'panel') return tab === 'browser' ? 'browser' : tab === 'terminal' ? 'terminal' : 'files';
  return 'chat';
}

/** Text inputs, selects and contenteditables (incl. the terminal's xterm textarea) keep Esc for themselves. */
const isEditable = (t: EventTarget | null): boolean =>
  t instanceof HTMLElement && (t.isContentEditable || t.matches('input, textarea, select'));

/** ticket 1962: the chat a Stop key ends: the one on screen. A popped-out changes window holds a chat it does not show. */
const shownChatId = (s: IdxState): string | null => (s.windowKind === 'view' && myViews(s)[0]?.kind !== 'session' ? null : selectActiveSessionId(s));

export function useGlobalShortcuts() {
  const actions = useActions();
  const requestStop = useRequestStop();
  const askStop = useAskStop();
  const store = useIdxStore();
  /** A page that is not a chat shows no panel, so a panel key there changes nothing (the stored open state stays as it was). */
  const panelHere = () => hasChatPanel(shownView(store.getState().view, store.getState().settingsReturn));
  /** ticket 2035: a chat read beside the Inbox list is the chat on screen: the keys and menu rows that act on "this chat" act on it. */
  const onScreen = (): { state: IdxState; actions: typeof actions } => {
    const r = readingNow(store);
    return r ? { state: readingState(store.getState(), r), actions: actions.reading(r) } : { state: store.getState(), actions };
  };
  const makeChatOps = useChatActionOps({ confirm: (run) => run() });
  const historyStep = useHistoryStep();
  /**
   * ticket 697: ⌘[ / ⌘] go Back / Forward between the chats and projects this window opened. With the Browser panel in focus the same
   * keys stay that panel's own Back / Forward (a page in focus never reaches here: main handles its keys).
   */
  const stepHistory = (dir: -1 | 1) => {
    const st = store.getState();
    if (focusedPaneNow() === 'panel' && st.rightPanel.open && st.rightPanel.tab === 'browser') {
      if (st.activeProjectId) (dir === -1 ? preload().browser.back : preload().browser.forward)(st.activeProjectId);
      return;
    }
    historyStep(dir);
  };
  /** ticket 665: ⌘. / Stop Turn asks "Stop this turn?" for the active chat while its turn runs (a stray key never sends a host call). */
  const stopTurn = () => {
    const id = shownChatId(onScreen().state);
    if (id) askStop(id);
  };
  /** Previous/next project tab in strip order, wrapping at the ends. */
  const cycleProject = (dir: 1 | -1) => {
    const st = store.getState();
    const order = stripOrder(st);
    if (order.length === 0) return;
    const at = st.activeProjectId ? order.indexOf(st.activeProjectId) : -1;
    const id = at < 0 ? order.at(dir === 1 ? 0 : -1) : order[(at + dir + order.length) % order.length];
    if (id && id !== st.activeProjectId) void actions.openProject(id);
  };
  /** ticket 182: ⌃Tab / ⌃⇧Tab walk this window's projects by recent use; releasing ⌃ ends the walk. */
  const walk = useRef<{ snapshot: string[]; cursor: number } | null>(null);
  const mru = useRef<string[]>([]);
  const cycleRecent = (dir: 1 | -1) => {
    const st = store.getState();
    const tabs = stripOrder(st);
    if (tabs.length < 2) return;
    if (!walk.current) walk.current = { snapshot: recentOrder(mru.current, tabs), cursor: 0 };
    const w = walk.current;
    const from = st.activeProjectId ? w.snapshot.indexOf(st.activeProjectId) : -1;
    w.cursor = nextRecent(w.snapshot.length, from < 0 ? 0 : w.cursor, dir);
    const id = w.snapshot[w.cursor];
    if (id) void actions.openProject(id);
  };
  useEffect(() => {
    const touch = (id: string | null) => { if (id) mru.current = touchMru(mru.current, id); };
    touch(store.getState().activeProjectId);
    const off = store.subscribe((s, prev) => { if (s.activeProjectId !== prev.activeProjectId && !walk.current) touch(s.activeProjectId); });
    const up = (e: KeyboardEvent) => {
      if (e.key !== 'Control' || !walk.current) return;
      walk.current = null;
      touch(store.getState().activeProjectId);
    };
    window.addEventListener('keyup', up, true);
    return () => { off(); window.removeEventListener('keyup', up, true); };
  }, [store]);
  /** ticket 339 / 1183 (R2A2): previous/next chat in the order the sidebar shows: the Needs you group first, then "This project" (pinned, then recent), wrapping at the ends. */
  const nudgeSize = (part: 'sidebar' | 'panel', dir: 1 | -1) => {
    const st = store.getState();
    const w = window.innerWidth;
    const side = sidebarWidthFor(st.sizes.sidebar, w);
    if (part === 'sidebar') { if (st.sidebarOpen && w >= LAYOUT.sidebar.narrowBelow) actions.resize('sidebar', clamp(side + dir * LAYOUT.handleNudge, sidebarBounds())); return; }
    if (!st.rightPanel.open || panePlacement(w, w < LAYOUT.sidebar.narrowBelow ? LAYOUT.sidebar.railWidth : st.sidebarOpen ? side : 0, false, true) !== 'dock') return;
    const b = panelBounds(w, st.sidebarOpen ? side : 0);
    actions.resize('panel', clamp((st.sizes.panel ?? defaultPanelWidth(w, st.sidebarOpen ? side : 0)) + dir * LAYOUT.handleNudge, b));
  };
  const cycleSession = (dir: 1 | -1) => {
    const st = store.getState();
    const next = adjacentStop(walkOrder(st, st.activeProjectId, Date.now()), selectActiveSessionId(st), dir);
    if (!next) return;
    if (next.projectId === st.activeProjectId) actions.selectSession(next.projectId, next.sessionId);
    else void actions.openChat(next.projectId, next.sessionId);
  };
  /** ticket 298: ⌥⇧⌘↑ / ⌥⇧⌘↓. The row keeps keyboard focus where it lands. */
  const moveSidebarRow = (to: 'up' | 'down') => {
    const t = reorderTargetNow(selectActiveSessionId(store.getState()));
    if (!t) return;
    const hadFocus = document.activeElement instanceof Element && document.activeElement.closest(`[data-reorder-id="${CSS.escape(t.id)}"]`) !== null;
    moveInList(actions, t.list, t.visible, t.id, to);
    if (hadFocus) requestAnimationFrame(() => document.querySelector<HTMLElement>(`[data-reorder-id="${CSS.escape(t.id)}"] button`)?.focus());
  };
  // ticket 183: no shortcut tip while a chat is waiting on you.
  useEffect(() => setHintAttentionProbe(() => waitingCount(store.getState()) > 0), [store]);
  // App menu ▸ About is not a key: it opens Settings ▸ About.
  useEffect(() => preload().onMenuCommand((c) => {
    noteCommandPress();
    // ticket 529: Chat menu ▸ Retry last answer / Rewind… / Stop chat: the same action the other menus offer; dimmed there, here a quiet note with the reason.
    const chatRow = Object.entries(CHAT_ACTIONS).find(([, a]) => typeof a === 'object' && 'command' in a && a.command === c);
    if (chatRow) {
      const st = onScreen().state;
      const id = selectActiveSessionId(st);
      const facts = id ? chatFacts(st, id, { inFront: true, resume: null }) : null;
      const action = facts && id ? buildChatActions('menubar', facts, makeChatOps(id, { rename: () => undefined })).find((a) => a.id === chatRow[0]) : undefined;
      if (!action) toast({ title: 'Open a chat first' });
      else if (action.disabled) toast({ title: `${action.label}: ${action.reason ?? 'not available'}` });
      else action.run();
      return;
    }
    if ((Object.values(TILES.commands) as string[]).includes(c)) {
      void runTileCommand(c, store.getState().view);
      return;
    }
    // ticket 639: menu bar ▸ Project runs a row of the project menu (placeMenu) for the project in front.
    const projectRow = Object.entries(PROJECT_MENU.commands).find(([, cmd]) => cmd === c);
    if (projectRow) {
      const st = store.getState();
      const p = st.activeProjectId ? st.projects[st.activeProjectId] : undefined;
      if (!runProjectRow(p, projectRow[0], actions, placeTargets(st, p?.id ?? ''))) toast({ title: p ? `${PROJECT_MENU.menuBarRows.find((r) => r.id === projectRow[0])?.label ?? ''}: not available here` : PROJECT_MENU.noProject });
      return;
    }
    // Ticket 530: View ▸ Right Panel ▸ Pop out panel runs the one registration the panel menu uses (nothing else pops a panel out).
    if (c === PANEL_MENU.popOutCommand) {
      const st = store.getState();
      // Files pops out what its view shows.
      const shown = st.rightPanel.tab === 'files' ? TAB_OF_VIEW[filesViewOf(paneKey(st))] : st.rightPanel.tab;
      const run = st.rightPanel.open ? usePanelPopOut.getState().byTab[shown] : undefined;
      if (run) run(); else toast({ title: PANEL_MENU.nothingToPopOut });
      return;
    }
    if (c === CHAT_STOP.closing.menuCommand) { useClosingHelp.getState().show(); return; }
    if (c === ABOUT.menuCommand) actions.openSettings('about');
    else if (c === WHATS_NEW.menuCommand) openWhatsNew(actions.openSettings);
    else if (c === DATA_REMOVAL.menuCommand) actions.openSettings('data');
    else if (c === OBSERVABILITY.menuCommand) openReport();
    else if (c === OBSERVABILITY.diagnosticsCommand) actions.openSettings('diagnostics');
    // ticket 1636: Restart to Update (menu, notification) opens the window's own sheet, never a native box.
    else if (c === UPDATE_RESTART_SHEET.menuCommand) requestRestart();
    // ticket 159: Dock ▸ Add Projects from Yantra… (shown only when Yantra data exists).
    else if (c === DOCK_MENU.yantraCommand) openYantraPicker();
  }), [actions, store, makeChatOps]);
  useShortcuts({
    palette: () => actions.setPaletteOpen(true),
    'shortcuts.guide': () => openShortcutsGuide(focusGroupNow(store.getState())),
    'attention.next': () => { actions.jumpToNextAttention(); focusWaitingCardSoon(); },
    'attention.prev': () => { actions.jumpToPrevAttention(); focusWaitingCardSoon(); },
    'review.next': () => actions.reviewNext(),
    // A popped-out window is a pinned lens. Replacing its chat here is undone by the view staying in front, so the new chat goes to the project window.
    'chat.new': () => {
      const s = store.getState();
      if (s.windowKind !== 'view') { void actions.newChat(); return; }
      const projectId = s.activeProjectId;
      if (!projectId) return;
      void preload().openPlace(projectId, { newChat: true }).then((r) => {
        if (r.here) toast({ title: VIEW_WINDOW.newChatStays });
      });
    },
    'projects.go': () => { actions.openProjects(); focusMainSoon(); }, // ticket 1183 (UX-61): the key moves focus into the view
    'activity.go': () => { actions.openActivity(); focusMainSoon(); },
    // ticket 1163: the Inbox (the Board's and Home's key; the Board route lands here too).
    'inbox.go': () => { actions.openHome(); focusMainSoon(); },
    // ticket 1264: All chats (every chat, search, filters, select many).
    'chats.go': () => { actions.openAllChats(); focusMainSoon(); },
    // ticket 461: a new item of the kind in focus (terminal, Browser tab), else a chat. The menu command and the key take this one path.
    'session.new': () => void actions.newInFocus(focusedPaneNow(), focusedKindNow()),
    // ticket 109: an empty sandbox project, opened like any project.
    'sandbox.new': () => void actions.newSandbox(),
    'claude.terminal': () => void actions.newTerminalChat(),
    // ticket 217: chat columns.
    'column.new': () => actions.newColumn(),
    'column.prev': () => actions.moveColumnFocus(-1),
    'column.next': () => actions.moveColumnFocus(1),
    // ticket 298: move the focused sidebar row (else the chat in front) within its group, and the focused column / terminal tab / project tab.
    'sidebar.moveUp': () => moveSidebarRow('up'),
    'sidebar.moveDown': () => moveSidebarRow('down'),
    'tab.moveLeft': () => actions.moveTab(-1, focusedPaneNow()),
    'tab.moveRight': () => actions.moveTab(1, focusedPaneNow()),
    // ticket 53 (D3): ⌘W closes what has focus (store/closeFocused.ts). An open dialog or menu keeps it (Esc closes those).
    'close.focused': () => { if (useOverlayStore.getState().count === 0) void actions.closeFocused(focusedPaneNow(), stripTabNow(), focusedKindNow()); },
    'tab.reopen': () => void actions.reopenClosed(),
    // ticket 1374: ⌥⌘W closes every tab of the strip that has focus (asking once only when a command would stop). No strip in focus: nothing.
    'tabs.closeAll': () => { if (useOverlayStore.getState().count === 0) closeAllInFocusedStrip(document.activeElement); },
    'settings.open': () => actions.openSettings(),
    'project.open': () => void actions.addFolder(),
    'panel.toggle': () => { if (panelHere()) actions.togglePanel(); },
    'panel.maximize': () => { if (panelHere()) actions.toggleMaximizePanel(); },
    'panel.files': () => { if (panelHere()) actions.openPanel('files', 'files'); },
    'panel.browser': () => { if (panelHere()) actions.openPanel('browser'); },
    'panel.diff': () => { if (panelHere()) actions.openPanel('diff'); },
    'panel.terminal': () => { if (panelHere()) actions.openPanel('terminal'); },
    'panel.details': () => { if (panelHere()) actions.openPanel('details'); },
    'panel.info': () => { if (panelHere()) actions.openPanel('info'); },
    'drawer.toggle': () => actions.toggleDrawer(),
    // ticket 7: ⌥⌘N pops the chat in front out into its own window; ⌥⌘B docks it back.
    'view.popOut': () => void onScreen().actions.popOutChat(),
    'view.dockBack': () => void actions.dockBack(),
    // There is no sidebar in a popped-out window. Flipping the flag would lie about a control that is not on screen.
    'sidebar.toggle': () => { if (store.getState().windowKind === 'view') return; actions.toggleSidebar(); },
    // ticket 211: Display size for this window.
    'view.zoomIn': () => stepDisplaySize(1),
    'view.zoomOut': () => stepDisplaySize(-1),
    'view.zoomReset': () => resetDisplaySize(),
    'turn.stop': stopTurn,
    'composer.focus': () => onScreen().actions.focusComposer(),
    'project.prev': () => cycleProject(-1),
    'project.next': () => cycleProject(1),
    'project.quickSwitch': () => actions.setPaletteOpen(true, 'switch'),
    'project.recent': () => cycleRecent(1),
    'project.recentBack': () => cycleRecent(-1),
    'history.back': () => stepHistory(-1),
    'history.forward': () => stepHistory(1),
    'session.pin': () => { // ticket 1183 (UX-62): ⌥⌘P pins or unpins the chat in front
      const st = onScreen().state;
      const id = selectActiveSessionId(st);
      const s = id ? st.sessions[id] : undefined;
      if (id && s) void actions.setPinned(id, !s.pinned);
    },
    'archive.go': () => actions.openArchive(),
    // ticket 1183 (R2A2, UX-60): keyboard resizing without Tab stops on the handles.
    'sidebar.section': () => jumpSidebarSection(),
    'sidebar.wider': () => nudgeSize('sidebar', 1),
    'sidebar.narrower': () => nudgeSize('sidebar', -1),
    'panel.wider': () => nudgeSize('panel', 1),
    'panel.narrower': () => nudgeSize('panel', -1),
    'region.next': () => { stepRegion(1); },
    'region.prev': () => { stepRegion(-1); },
    'session.prev': () => cycleSession(-1),
    'session.next': () => cycleSession(1),
    'project.switch': (i) => {
      // ticket 1266: while the model tray is open, ⌘1–⌘9 pick its rows instead of switching projects.
      const slot = useSwitcher.getState().slot;
      if (useSwitcher.getState().scope !== null && slot) { slot(i ?? 0); return; }
      // ticket 638: slot N is the Nth tab as the strip shows it (pinned first), the number shown on it while ⌘ is held.
      const id = shownStripOrder(store.getState())[i ?? 0];
      if (id) void actions.openProject(id);
    },
    // Slot N is the Nth chat the sidebar shows (Needs you, then this project's rows). Command-1 through 9 stay projects.
    'session.switch': (i) => {
      if (i === undefined) return;
      const st = store.getState();
      const stop = walkOrder(st, st.activeProjectId, Date.now())[i];
      if (!stop) return;
      if (stop.projectId === st.activeProjectId) actions.selectSession(stop.projectId, stop.sessionId);
      else void actions.openChat(stop.projectId, stop.sessionId);
    },
  });
  useEffect(() => {
    // ticket 633: every focus or click on an element sets the area; focus falling to <body> (a closed tab) does not.
    // The panel group goes with it; panel chrome outside any group (the panel itself, after its group closed) keeps the group that had it.
    const note = (e: Event) => {
      if (!(e.target instanceof Element) || e.target === document.body) return;
      const pane = paneOf(e.target);
      const kind = paneKindOf(e.target);
      notePane(pane, pane === 'panel' && !kind ? undefined : kind);
    };
    window.addEventListener('pointerdown', note, true);
    window.addEventListener('focusin', note, true);
    return () => { window.removeEventListener('pointerdown', note, true); window.removeEventListener('focusin', note, true); };
  }, []);
  // Esc stops the turn from anywhere that does not own Esc itself: not in a text field (the composer
  // handles its own Esc), not while a dialog/menu is open, not when a surface already consumed it.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.defaultPrevented || !hitShortcut(e, 'turn.stopAsk')) return;
      // ticket 1165: in Settings, Esc goes back (SettingsView); it never stops a turn there.
      if (isEditable(e.target) || useOverlayStore.getState().count > 0 || store.getState().view === 'settings') return;
      const id = shownChatId(store.getState()); // not the Inbox's reader: there Esc closes the reader (InboxPage)
      if (id) requestStop(id); // Ticket 1183: queued messages go together; with nothing queued, stop only when "Stop with a single Esc" is on
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  });
  // ticket 1183 (UX-59): F6 / Shift+F6 walk the areas (sidebar, chat, message box, panel). A bare function key is not a chord, so it has its own listener.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (useOverlayStore.getState().count > 0) return;
      if (hitShortcut(e, 'region.next')) { e.preventDefault(); stepRegion(1); }
      else if (hitShortcut(e, 'region.prev')) { e.preventDefault(); stepRegion(-1); }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
}
