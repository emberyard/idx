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
import { filesViewOf, groupKey, paneKey, usePaneStore } from '../panes/paneStore';
import { type GroupKind, groupKinds, groupsThatFit } from '../panes/tiling';
import { useChatScope, useChatSessionId } from '../store/chatScope';
import { detailsMemory } from '../details/detailsMemory';
import { useSubagentBoard } from '../subagents/boardStore';
import { type PanelExpand, PaneTiles } from './PaneGroups';
import { focusIsLost } from '../ui/focus';
import { openedByApp } from '../usage/UsageTimelineRecorder';

/**
 * The right side is a pane area of GROUPS, one per kind of tool (Browser, Terminal, Files). Each group has its own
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
      // ticket 2018: closing one pane goes to another pane before it goes to Details.
      const first = allPanes(next).find((p) => p !== 'info') ?? allPanes(next)[0];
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
  const width = fit?.width ?? PANES.detailsRowWidth;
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
      {/* ticket 2034: no title row: the close button stands at the end of the view's own tab row, which leaves it the room. */}
      <div className="absolute right-2 top-0 layer-raised flex h-group-header items-center [&_button]:app-no-drag">
        <Tooltip label={closeLabel}>
          <IconButton label={closeLabel} size="sm" variant="quiet" data-testid="details-close" data-pane-close="info" onClick={() => { cmd.close('info'); actions.focusComposer(); }}><X /></IconButton>
        </Tooltip>
      </div>
      <div className="flex min-h-0 flex-1 flex-col [&_button]:app-no-drag">{views.info ?? null}</div>
    </section>
  );
}

export function RightPanel({ views, group }: { views: Partial<Record<PanelTab, ReactNode>>; group?: PaneGroup }) {
  const frontTab = useIdx((s) => s.rightPanel.tab);
  const frontOpen = useIdx((s) => s.rightPanel.open);
  // Every ask writes a new object, also one for the pane already named (ticket 1930: Changes, Reports and Opened all name Files).
  const frontAsk = useIdx((s) => s.rightPanel);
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
  useLayoutEffect(() => {
    const was = asked.current;
    asked.current = { key: paneOwner, open, tab };
    if (passive || !open || !paneOwner || (was && was.key !== paneOwner)) return;
    const l = usePaneStore.getState().get(paneOwner);
    const next = openPane(l, tab, ASK_INTO_TABS, was?.tab);
    if (next !== l) usePaneStore.getState().set(paneOwner, next);
  }, [frontAsk, open, tab, paneOwner]); // eslint-disable-line react-hooks/exhaustive-deps

  const [area, setArea] = useState<HTMLDivElement | null>(null);
  const size = useAreaSize(area);
  const visible = useMemo(() => (saved.columns.length > 0 ? saved : openPane(EMPTY_LAYOUT, tab, ASK_INTO_TABS)), [saved, tab]);
  const allKinds = useMemo(() => groupKinds(visible), [visible]);
  // ticket 2018: with one right column the panes wait, still open, while Details is shown.
  const only = group ? null : shell.only;
  const kinds = useMemo(() => (only === 'details' ? [] : allKinds), [only, allKinds]);
  // ticket 2006: one more pane than the area can show usably: the one opened first is put away (its button brings it back), never the one asked for.
  const before = useRef({ key: paneOwner, kinds });
  useEffect(() => {
    const was = before.current;
    before.current = { key: paneOwner, kinds };
    if (!paneOwner || !size || was.key !== paneOwner || was.kinds.length === 0) return;
    const added = kinds.filter((k) => !was.kinds.includes(k));
    if (added.length !== 1) return;
    let next = usePaneStore.getState().get(paneOwner);
    const oldest = allPanes(next).filter((k) => k !== 'info' && k !== added[0]);
    for (let over = kinds.length - groupsThatFit(size.w, size.h); over > 0 && oldest.length > 0; over--) next = closePane(next, oldest.shift()!);
    if (next !== usePaneStore.getState().get(paneOwner)) usePaneStore.getState().set(paneOwner, next);
  }, [kinds, paneOwner, size]);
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
  const withDetails = (!!group || panelReplaces || maximized) && only !== 'panes' && hasPane(visible, 'info');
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

/** Files on its Opened view with nothing opened (no item, no sub-agent board), and no other pane: a chat coming to the front does not bring that back. */
export function onlyEmptyOpened(l: PaneLayout, key: string): boolean {
  if (!allPanes(l).every((k) => k === 'files') || filesViewOf(key) !== 'opened') return false;
  const chat = key.startsWith('chat:') ? key.slice(5) : null;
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
    // A layout of an empty Opened view alone is no panes at all: the chat comes back without an empty column.
    // ticket 2018: the side asked for last comes back to the front; with one right column only that side is drawn.
    const last = allPanes(l).find((p) => p === usePaneStore.getState().front[key]);
    const first = onlyEmptyOpened(l, key) ? undefined : last ?? allPanes(l)[0];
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
  const frontSeen = useRef(key);
  useEffect(() => {
    // Not on the switch itself: `tab` is still the other chat's there.
    const same = frontSeen.current === key;
    frontSeen.current = key;
    if (same && open && key) usePaneStore.getState().setFront(key, tab);
  }, [key, open, tab]);
  // ticket 1273: the chat in front opening or putting away its panes is remembered per chat (a switch of chat is not that).
  const seen = useRef({ key, open });
  useEffect(() => {
    const was = seen.current;
    seen.current = { key, open };
    if (key && was.key === key && was.open !== open) usePaneStore.getState().setHidden(key, !open);
  }, [key, open]);
  return null;
}
