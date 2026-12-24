import { ArrowLeft, X } from 'lucide-react';
import { useMemoryShown } from '../details/memoryShown';
import { poppedElsewhere, selectActiveSessionId } from '../store/selectors';
import { PANEL_MENU, PANES } from '#config';
import { useRegisterPopOut } from './panelPopOut';
import { type ReactNode, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import type { PanelTab } from '../host/rpc';
import { useActions, useIdx } from '../store/context';
import { useDetailsFit, useShell } from '../shell/AppShell';
import { Button, IconButton, ResizeHandle, Tooltip } from '../ui';
import { activate, allPanes, closePane, EMPTY_LAYOUT, hasPane, type Limits, openPane, type PaneLayout } from '../panes/paneLayout';
import { groupKey, paneKey, usePaneStore } from '../panes/paneStore';
import { type GroupKind, groupKinds } from '../panes/tiling';
import { useChatScope, useChatSessionId } from '../store/chatScope';
import { detailsMemory, useChatDetails } from '../details/detailsMemory';
import { useSubagentBoard } from '../subagents/boardStore';
import { type PanelExpand, PaneTiles } from './PaneGroups';
import { focusIsLost } from '../ui/focus';
import { openedByApp } from '../usage/UsageTimelineRecorder';

/**
 * The right side is a pane area of GROUPS, one per kind of tool (Browser, Terminal, Changes, Files, Reports, Opened). Each group has its own
 * header (its kind, its own tabs, enlarge, close). Groups tile by how many are open and how wide the area is (panes/tiling.ts) and resize by the
 * hairlines between them. Details is not a group: it is a fixed column beside the chat (DetailsColumn).
 *
 * What is saved per chat is which kinds are open (the same layout the header buttons read); an older arrangement of tabs in columns and rows
 * simply becomes one group per kind, so nothing that was open is lost.
 *
 * Every way into a pane still works: the header buttons, ⌃⌘1…6, the View menu, ⌘K and a click in the chat all ask `openPanel(tab)`.
 */
/** What asking for a pane may do to the layout: it joins the open ones (the tiling decides where it sits). */
const ASK_INTO_TABS: Limits = { cols: 1, rows: 1 };

/**
 * ticket 1273: whose panes: inside a chat group (two or more chats on the row), that group's chat; else the chat in front. The focused
 * group's key is the same as the window's, so the window's commands (⌘J, ⌃⌘1…6, the View menu) act on the focused group.
 */
export function useScopedPaneKey(): string | null {
  const scope = useChatScope();
  const projectId = useIdx((s) => s.activeProjectId);
  const front = useIdx(paneKey);
  return scope && scope.columns > 1 ? groupKey(scope.sessionId, projectId) : front;
}

/** The project's saved layout and the commands that change it (shared by the panes and the header buttons). */
export function usePaneCommands() {
  const actions = useActions();
  const key = useScopedPaneKey();
  const layout = usePaneStore((s) => (key ? s.byChat[key] ?? EMPTY_LAYOUT : EMPTY_LAYOUT));
  const write = (next: PaneLayout) => { if (key) usePaneStore.getState().set(key, next); };
  return {
    layout,
    /** Takes a pane out; the last one closes the panel, and the pane in front moves to one still shown. */
    close(k: PanelTab) {
      const next = closePane(usePaneStore.getState().get(key), k);
      write(next);
      const first = allPanes(next)[0];
      if (!first) { actions.closePanel(); return; }
      // The tab the app thinks is in front must stay in the layout, so the next ask for it opens it again.
      openedByApp(() => actions.openPanel(first));
    },
    /** Opens a pane (it joins the open ones) and brings the panel up. */
    open(k: PanelTab) { write(openPane(usePaneStore.getState().get(key), k, ASK_INTO_TABS)); actions.openPanel(k); },
    show(k: PanelTab) { write(activate(usePaneStore.getState().get(key), k)); actions.openPanel(k); },
    setLayout: write,
  };
}

function useAreaSize(el: HTMLElement | null): { w: number; h: number } | null {
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  useLayoutEffect(() => {
    if (!el) return undefined;
    const read = (box?: { width: number; height?: number | undefined }) => {
      const r = el.getBoundingClientRect();
      const w = box?.width || r.width;
      // A height not measured yet (a hidden window, a test DOM) reads as the window's.
      const h = box?.height || r.height || window.innerHeight;
      if (w <= 0) return;
      setSize((p) => (p && Math.round(p.w) === Math.round(w) && Math.round(p.h) === Math.round(h) ? p : { w, h }));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver((entries) => read(entries[0]?.contentRect));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return size;
}

function PanelBack() {
  const actions = useActions();
  const live = useIdx((s) => {
    const id = selectActiveSessionId(s);
    const session = id ? s.sessions[id] : undefined;
    return session?.status === 'working';
  });
  return (
    <Button size="sm" variant="quiet" data-panel-back data-live={live || undefined} onClick={() => actions.closePanel()}>
      <ArrowLeft aria-hidden />{PANEL_MENU.backToChat}{live ? <span className="text-muted-foreground"> · Writing</span> : null}
    </Button>
  );
}

/** ticket 1273: a chat group's own panes: `focused` = the group the window's keys act on; `maxCols` = pane columns the row gives it (kept for the row's budget). */
export interface PaneGroup { focused: boolean; maxCols: number; idBase: string }

/**
 * Details: a column beside the chat (a hairline at its left), never a tab among the panes. It scrolls on its own. ticket 1403: its left edge drags
 * (arrow keys too) between `PANES.detailsMin` and `detailsMax`; the width is remembered on this Mac and a double-click puts the default back.
 */
export function DetailsColumn({ views, alone = false }: { views: Partial<Record<PanelTab, ReactNode>>; alone?: boolean }) {
  const fit = useDetailsFit();
  const resizable = !alone && fit !== null;
  const width = fit?.width ?? PANES.detailsWidth;
  const actions = useActions();
  const cmd = usePaneCommands();
  const closeLabel = PANES.copy.close(PANEL_MENU.tabLabel.info);
  return (
    <section aria-label={PANEL_MENU.tabLabel.info} data-details-column data-alone={alone || undefined}
      style={alone ? undefined : { width }}
      className={cn('relative flex min-h-0 min-w-0 flex-col border-l border-separator', alone ? 'flex-1' : 'shrink-0')}>
      {!resizable ? null : (
        <ResizeHandle orientation="vertical" label={PANEL_MENU.resizeDetails} direction={-1}
          value={width} min={PANES.detailsMin} max={fit.max} defaultValue={PANES.detailsWidth}
          onChange={(v) => usePaneStore.getState().setDetailsWidth(v)} onReset={() => usePaneStore.getState().setDetailsWidth(null)} onDragChange={actions.setResizing}
          stretch={false} className="absolute inset-y-0 left-0 z-raised -translate-x-1/2" />
      )}
      <div className="flex h-chat-header shrink-0 items-center border-b border-separator pl-4.5 pr-1.5 type-ui font-medium text-foreground [&_button]:app-no-drag">
        <span className="min-w-0 flex-1 truncate">{PANEL_MENU.tabLabel.info}</span>
        <Tooltip label={closeLabel}>
          <IconButton label={closeLabel} size="sm" variant="quiet" data-testid="details-close" data-pane-close="info" onClick={() => { cmd.close('info'); actions.focusComposer(); }}><X /></IconButton>
        </Tooltip>
      </div>
      <div className="flex min-h-0 flex-1 flex-col">{views.info ?? null}</div>
    </section>
  );
}

export function RightPanel({ views, group }: { views: Partial<Record<PanelTab, ReactNode>>; group?: PaneGroup }) {
  const frontTab = useIdx((s) => s.rightPanel.tab);
  const frontOpen = useIdx((s) => s.rightPanel.open);
  const passive = !!group && !group.focused;
  const maximized = useIdx((s) => s.panelMaximized) && !group;
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionId = useChatSessionId();
  const actions = useActions();
  const shell = useShell();
  const panelReplaces = shell.panelReplaces && !group;
  const cmd = usePaneCommands();
  const saved = cmd.layout;
  // A group that is not focused shows its own panes as saved; the window's asks (open, tab) belong to the focused group.
  const open = passive ? true : frontOpen;
  const tab: PanelTab = passive ? (allPanes(saved)[0] ?? frontTab) : frontTab;
  const diffPopped = useIdx((s) => (s.activeProjectId ? poppedElsewhere(s, { kind: 'diff', projectId: s.activeProjectId, ref: {} }) !== null : false));
  useRegisterPopOut('diff', projectId && !diffPopped && !passive ? () => void actions.popOut({ kind: 'diff', projectId, ref: sessionId ? { sessionId } : {} }) : null);

  // The pane the app asked for is always in this chat's layout. A switch of chat is not an ask: the chat brings its own panes
  // (PanesFollowChat), so only a change of `open` or `tab` for the same chat adds one.
  const paneOwner = useScopedPaneKey();
  const asked = useRef<{ key: string | null; open: boolean; tab: PanelTab } | null>(null);
  // ticket 1274: Opened was asked for in this run (a click, a key), not brought back by a restore.
  const [openedAsked, setOpenedAsked] = useState(false);
  useLayoutEffect(() => {
    const was = asked.current;
    asked.current = { key: paneOwner, open, tab };
    const asks = was !== null && open && tab === 'details' && (was.tab !== tab || !was.open || was.key !== paneOwner);
    if (asks) setOpenedAsked(true); else if (tab !== 'details') setOpenedAsked(false);
    if (passive || !open || !paneOwner || (was && was.key !== paneOwner)) return;
    const l = usePaneStore.getState().get(paneOwner);
    // Opened alone and empty, not asked for in this run (a restored layout, a chat coming back): no column of "Nothing opened yet".
    if (!asks && tab === 'details' && onlyEmptyOpened(l, sessionId)) { actions.closePanel(); return; }
    const next = openPane(l, tab, ASK_INTO_TABS, was?.tab);
    if (next !== l) usePaneStore.getState().set(paneOwner, next);
  }, [open, tab, paneOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const size = useAreaSize(area);
  // ticket 1274 (real-app sweep 16): Opened with nothing in it never holds a place of its own beside other panes. It comes back where it was
  // as soon as something is opened in it, or when it is asked for.
  const details = useChatDetails(sessionId);
  const board = useSubagentBoard((s) => s.open);
  const memoryShown = useMemoryShown((s) => sessionId !== null && s.chat === sessionId);
  const openedEmpty = details.active === null && !board && !memoryShown && !openedAsked;
  const base = useMemo(() => (saved.columns.length > 0 ? saved : openPane(EMPTY_LAYOUT, tab, ASK_INTO_TABS)), [saved, tab]);
  const visible = useMemo(() => (openedEmpty ? withoutEmptyOpened(base) : base), [base, openedEmpty]);
  const kinds = useMemo(() => groupKinds(visible), [visible]);
  // Closing a group returns its space; the tool's own shells and pages keep running and come back when it is opened again.
  // ticket 1882: a group that closed itself (its last tab) sends focus to the message box only when that left focus nowhere. A ⌘W
  // holds focus on the panel, so it stays there.
  const closeGroup = useCallback((k: GroupKind, emptied?: boolean) => { cmd.close(k); if (!emptied || focusIsLost()) actions.focusComposer(); }, [cmd, actions]);
  // One expand per window: the panel covers the chat. A chat beside other chats, or a window so narrow the panel already covers the chat, has nothing to change.
  const expand = useMemo<PanelExpand>(() => ({
    expanded: maximized,
    blocked: group ? PANES.copy.expandColumns : panelReplaces ? PANES.copy.expandNarrow : null,
    toggle: () => actions.toggleMaximizePanel(),
  }), [maximized, group, panelReplaces, actions]);
  // Details sits in this panel only where the shell has no column for it: a chat group's own panes, a window too narrow for a column, a maximized panel.
  const withDetails = (!!group || panelReplaces || maximized) && hasPane(visible, 'info');
  const idBase = group?.idBase ?? 'panel';
  return (
    <div data-pane-workspace data-groups={kinds.length} data-focused={!passive || undefined} tabIndex={-1} className="relative flex min-h-0 flex-1 flex-col outline-none">
      {panelReplaces && !maximized ? (
        <div data-pane-header className="flex h-group-header shrink-0 items-center px-2"><PanelBack /></div>
      ) : null}
      <div className="relative flex min-h-0 flex-1">
        {withDetails ? <DetailsColumn views={views} alone={kinds.length === 0} /> : null}
        {kinds.length > 0 ? (
          <div ref={setArea} data-pane-area className={cn('flex min-h-0 min-w-0 flex-1', withDetails && 'border-l border-separator')}>
            {<PaneTiles kinds={kinds} width={size?.w ?? 1200} chatKey={paneOwner} views={views} expand={expand} closeGroup={closeGroup} idBase={idBase} />}
          </div>
        ) : null}
      </div>
    </div>
  );
}

/** Opened left out of what is drawn, when other panes are there to show (the saved layout keeps its place). */
export function withoutEmptyOpened(l: PaneLayout): PaneLayout {
  const kinds = l.columns.flatMap((c) => c.stacks.flatMap((s) => s.tabs));
  return kinds.includes('details') && kinds.length > 1 ? closePane(l, 'details') : l;
}

/** The layout holds no pane but Opened, and nothing is opened in it (no item, no sub-agent board): drawing it would be an empty column. */
export function onlyEmptyOpened(l: PaneLayout, chat: string | null): boolean {
  if (!allPanes(l).every((k) => k === 'details')) return false;
  const active = chat ? detailsMemory.get(chat).active : null;
  return active === null && !useSubagentBoard.getState().open && (chat === null || useMemoryShown.getState().chat !== chat);
}

/** Kept for callers that ask whether a pane is open in the project in front (the header buttons). */
export const paneOpen = (l: PaneLayout, k: PanelTab): boolean => hasPane(l, k);

/**
 * Owner, 21 Nov: panes belong to a chat. When the chat in front changes, the panel shows that chat's own panes, or closes when it has
 * none; the chat left behind keeps its layout for when it comes back. Mounted once per window (App).
 */
export function PanesFollowChat() {
  const actions = useActions();
  const key = useIdx(paneKey);
  const open = useIdx((s) => s.rightPanel.open);
  const prev = useRef(key);
  useEffect(() => {
    const was = prev.current;
    prev.current = key;
    if (was === key || key === null) return;
    // A draft has no chat, so its panes are kept per project: a switch between two drafts keeps the window's panel as the person left it (open stays open, closed stays closed).
    if (was !== null && was.startsWith('project:') && key.startsWith('project:')) return;
    const l = usePaneStore.getState().get(key);
    // A layout of Opened alone, with nothing opened in it, is no panes at all: the chat comes back without an empty column.
    const chatId = key.startsWith('chat:') ? key.slice(5) : null;
    const first = onlyEmptyOpened(l, chatId) ? undefined : allPanes(l)[0];
    // ticket 1273: a chat whose panes were put away (⌘J) keeps them away when it comes to the front again.
    if (!first || usePaneStore.getState().hidden[key]) { actions.closePanel(); return; }
    openedByApp(() => actions.openPanel(first));
  }, [key, actions]);
  // Details is a column of the shell, not a group: asking for it (a key, a click in the chat) puts it in this chat's layout even when no group is drawn.
  const tab = useIdx((s) => s.rightPanel.tab);
  const groupsOn = usePaneStore((s) => s.groupsOn);
  const infoKey = useRef(key);
  useEffect(() => {
    const same = infoKey.current === key;
    infoKey.current = key;
    if (!same || groupsOn || !open || !key || tab !== 'info') return;
    const l = usePaneStore.getState().get(key);
    if (!hasPane(l, 'info')) usePaneStore.getState().set(key, openPane(l, 'info', ASK_INTO_TABS));
  }, [open, tab, key, groupsOn]);
  // ticket 1273: the chat in front opening or putting away its panes is remembered per chat (a switch of chat is not that).
  const seen = useRef({ key, open });
  useEffect(() => {
    const was = seen.current;
    seen.current = { key, open };
    if (key && was.key === key && was.open !== open) usePaneStore.getState().setHidden(key, !open);
  }, [key, open]);
  return null;
}
