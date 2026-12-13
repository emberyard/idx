import { CHAT_INFO, keysFor, PANEL_MENU, TOP_BAR } from '#config';
import { useChatRoster } from '../agentruns/useRoster';
import { Bot, ClipboardList, FileDiff, FolderTree, Globe, ListChecks, type LucideIcon, PanelRight, Server, SquareTerminal } from 'lucide-react';
import { useActions, useIdx } from '../store/context';
import { selectPanelOpen } from '../store/selectors';
import { hasPane } from '../panes/paneLayout';
import { usePaneCommands, useScopedPaneKey } from '../panel/RightPanel';
import { usePaneStore } from '../panes/paneStore';
import { useChatScope, useChatSessionId } from '../store/chatScope';
import { Button, DropdownMenu, IconButton, type MenuEntry, Tooltip } from '../ui';
import { useHostUi } from '../host/hostSession';
import { waitCauseOf } from '../store/needsYou';
import { cn } from '../lib/cn';
import { useLayoutEffect, useRef, useState } from 'react';
import { openWork } from '../agentruns/agentsMemory';
import { useInfoTab } from '../info/infoTab';
import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useWindowSize } from '../lib/useWindowSize';
import { useMasterHere } from '../master/useMaster';

type ToggleTab = (typeof TOP_BAR.panelToggles)[number];
const ICON: Record<ToggleTab, LucideIcon> = { info: ListChecks, files: FolderTree, browser: Globe, terminal: SquareTerminal };
const KEY = { info: 'panel.info', diff: 'panel.diff', files: 'panel.files', browser: 'panel.browser', terminal: 'panel.terminal' } as const satisfies Record<ToggleTab | 'diff', string>;

/** ticket 1570: the width of the header this group sits in, by layout (not a window breakpoint): words from `TOP_BAR.panelLabelsFrom`; unknown reads as roomy. */
function useHeaderWidth(ref: React.RefObject<HTMLElement | null>): number | null {
  const [w, setW] = useState<number | null>(null);
  useLayoutEffect(() => {
    const host = ref.current?.closest('header');
    if (!host) return undefined;
    const read = (): void => { const x = Math.round(host.getBoundingClientRect().width); if (x > 0) setW(x); };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(read);
    ro.observe(host);
    return () => ro.disconnect();
  }, [ref]);
  return w;
}

/**
 * ticket 1600: the panels the four named buttons do not cover (Changes, Work, the coordinator's work list in a narrow window, This Mac), as rows of
 * the chat's ... menu under its Panels group. The separate More button is gone; this is the one place those panels are opened from the header.
 */
export function usePanelMenu(): { entries(): MenuEntry[] } {
  const panes = usePaneCommands();
  const actions = useActions();
  const scope = useChatScope();
  const grouped = !!scope && scope.columns > 1;
  const passive = grouped && !scope.focused;
  const key = useScopedPaneKey();
  const hidden = usePaneStore((s) => (key ? s.hidden[key] === true : false));
  const windowOpen = useIdx(selectPanelOpen);
  const open = passive ? !hidden : windowOpen;
  const chat = useChatSessionId();
  const { counts } = useChatRoster(chat);
  const master = useMasterHere();
  const { width } = useWindowSize();
  const hostLabel = useHostUi((s) => s.label);
  const setHostOpen = useHostUi((s) => s.setOpen);
  const toggle = (t: string, on: boolean): void => { if (on) panes.close(t as never); else panes.open(t as never); };
  const on = (t: string): boolean => open && hasPane(panes.layout, t as never);
  const entry = (t: 'diff' | 'agents' | 'work', icon: LucideIcon, onSelect: () => void, lit: boolean): MenuEntry => (
    { kind: 'item', id: `more-${t}`, label: t === 'agents' ? CHAT_INFO.tabs.work : PANEL_MENU.tabLabel[t], description: TOP_BAR.panelMore.what[t] ?? '', icon, checked: lit, ...(t === 'diff' ? { keys: keysFor(KEY.diff) } : {}), onSelect });
  const workOpen = open && hasPane(panes.layout, 'info') && useInfoTab.getState().tab === 'work';
  const entries = (): MenuEntry[] => {
    const list: MenuEntry[] = [entry('diff', FileDiff, () => toggle('diff', on('diff')), on('diff'))];
    // The Agents panel is the Work tab now: the same list, opened in Details.
    if (counts.total > 0 && chat) list.push(entry('agents', Bot, () => openWork(actions, chat), workOpen));
    if (master.master && !master.draft && width < MASTER_CHAT.master.panel.minWindow) list.push(entry('work', ClipboardList, () => toggle('work', on('work')), on('work')));
    if (!passive) list.push({ kind: 'item', id: 'more-host', label: hostLabel, description: TOP_BAR.panelMore.hostLine, icon: Server, onSelect: () => setHostOpen(true) });
    return list;
  };
  return { entries };
}

/**
 * ticket 1259 / ticket 1570: what you can open beside the chat, named. Four buttons (`TOP_BAR.panelToggles`) with a word each while the header is wide
 * (an icon with the name on hover when it is narrow), each opens its pane or closes it when it is open. ticket 1600: the rest (Changes, Work, This Mac)
 * are the Panels group of the chat's ... menu (`usePanelMenu`); there is no second menu here. Needs you is the only count: an amber dot before the word and the count in normal text on Details. The
 * Agents running count is not shown in the header.
 */
export function PanelToggles() {
  const panes = usePaneCommands();
  // ticket 1273: in a chat group the buttons light for THAT chat's panes; a group that is not focused shows its panes unless put away.
  const scope = useChatScope();
  const grouped = !!scope && scope.columns > 1;
  const passive = grouped && !scope.focused;
  const key = useScopedPaneKey();
  const hidden = usePaneStore((s) => (key ? s.hidden[key] === true : false));
  const windowOpen = useIdx(selectPanelOpen);
  const open = passive ? !hidden : windowOpen;
  const toggle = (t: string, on: boolean): void => { if (on) panes.close(t as never); else panes.open(t as never); };
  const on = (t: string): boolean => open && hasPane(panes.layout, t as never);
  const root = useRef<HTMLDivElement>(null);
  const headerW = useHeaderWidth(root);
  const labelled = headerW === null || headerW >= TOP_BAR.panelLabelsFrom;
  // ticket 1655: a very narrow header (a 720 px window) keeps ONE button; the four panels are its menu rows, so the title keeps its room.
  const oneMenu = headerW !== null && headerW < TOP_BAR.panelGroupBelow;
  const chat = useChatSessionId();
  const needs = useIdx((s) => { const x = chat ? s.sessions[chat] : undefined; return chat && x && waitCauseOf(s, x) !== null ? Math.max(1, s.permissions[chat]?.length ?? 0) : 0; });
  if (oneMenu) {
    const anyLit = TOP_BAR.panelToggles.some((t) => on(t));
    return (
      <div ref={root} data-testid="panel-toggles" data-grouped="" className="app-no-drag flex shrink-0 items-center gap-0.5">
        <DropdownMenu label={TOP_BAR.panelsMenu} side="bottom" align="end"
          entries={TOP_BAR.panelToggles.map((t): MenuEntry => ({ kind: 'item', id: `panel-${t}`, label: PANEL_MENU.tabLabel[t], icon: ICON[t], checked: on(t), keys: keysFor(KEY[t]), onSelect: () => toggle(t, on(t)) }))}
          trigger={(p) => (
            <IconButton {...p} size="md" variant="quiet" label={needs > 0 ? `${TOP_BAR.panelsMenu}. ${TOP_BAR.panelMore.needsYou(needs)}` : TOP_BAR.panelsMenu} aria-pressed={anyLit}>
              <span className="relative inline-grid place-items-center">
                <PanelRight aria-hidden />
                {needs > 0 ? <span data-needs-dot aria-hidden className="absolute -right-1 -top-1 size-1.5 rounded-full bg-attn-text" /> : null}
              </span>
            </IconButton>
          )} />
      </div>
    );
  }
  return (
    <div ref={root} data-testid="panel-toggles" data-labelled={labelled || undefined} className="app-no-drag flex shrink-0 items-center gap-0.5">
      {TOP_BAR.panelToggles.map((t) => {
        const Icon = ICON[t];
        const name = PANEL_MENU.tabLabel[t];
        const lit = on(t);
        const attrs = passive ? { 'data-pane-toggle': t } : { 'data-panel-toggle': t };
        const dot = t === 'info' && needs > 0;
        return (
          <Tooltip key={t} label={dot ? `${name}. ${TOP_BAR.panelMore.needsYou(needs)}` : t === 'terminal' ? `${name}. ${TOP_BAR.panelMore.what.terminal}` : name} keys={keysFor(KEY[t])} side="bottom">
            {labelled ? (
              <Button variant="quiet" size="sm" aria-label={name} aria-pressed={lit} {...attrs} {...(dot ? { 'aria-description': TOP_BAR.panelMore.needsYou(needs) } : {})}
                className={cn('shrink-0 gap-1.5', lit ? 'text-foreground' : 'text-muted-foreground')} onClick={() => toggle(t, lit)}>
                <Icon aria-hidden />
                <span>{name}</span>
                {/* ticket 1617: one signal, the count, in the Needs you ink; the icon-only button keeps its dot */}
                {dot ? <span data-needs-count className="tabular-nums text-attn-text">{needs}</span> : null}
              </Button>
            ) : (
              <IconButton size="md" variant="quiet" label={name} aria-pressed={lit} {...attrs} {...(dot ? { 'aria-description': TOP_BAR.panelMore.needsYou(needs) } : {})} onClick={() => toggle(t, lit)}>
                <span className="relative inline-grid place-items-center">
                  <Icon aria-hidden />
                  {dot ? <span data-needs-dot aria-hidden className="absolute -right-1 -top-1 size-1.5 rounded-full bg-attn-text" /> : null}
                </span>
              </IconButton>
            )}
          </Tooltip>
        );
      })}
    </div>
  );
}
