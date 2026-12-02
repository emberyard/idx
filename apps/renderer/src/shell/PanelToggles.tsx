import { keysFor, PANEL_MENU, TOP_BAR } from '#config';
import { useChatRoster } from '../agentruns/useRoster';
import { Bot, ChevronDown, ClipboardList, Ellipsis, FileDiff, FolderTree, Globe, ListChecks, type LucideIcon, Server, SquareTerminal } from 'lucide-react';
import { useIdx } from '../store/context';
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
import { useAgentsMemory } from '../agentruns/agentsMemory';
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
 * ticket 1259 / ticket 1570: what you can open beside the chat, named. Four buttons (`TOP_BAR.panelToggles`) with a word each while the header is wide
 * (an icon with the name on hover when it is narrow), each opens its pane or closes it when it is open; the rest are under one More menu with a line
 * of what each is (`TOP_BAR.panelMore`). Needs you is the only count: the count in the amber ink after the word on Details (a dot only on the icon-only buttons). The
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
  const root = useRef<HTMLDivElement>(null);
  const headerW = useHeaderWidth(root);
  const labelled = headerW === null || headerW >= TOP_BAR.panelLabelsFrom;
  const chat = useChatSessionId();
  const needs = useIdx((s) => { const x = chat ? s.sessions[chat] : undefined; return chat && x && waitCauseOf(s, x) !== null ? Math.max(1, s.permissions[chat]?.length ?? 0) : 0; });
  const { counts } = useChatRoster(chat);
  const master = useMasterHere();
  const { width } = useWindowSize();
  const hostLabel = useHostUi((s) => s.label);
  const setHostOpen = useHostUi((s) => s.setOpen);
  const [menuOpen, setMenuOpen] = useState(false);
  const toggle = (t: string, on: boolean): void => { if (on) panes.close(t as never); else panes.open(t as never); };
  const entry = (t: 'diff' | 'agents' | 'work', icon: LucideIcon, onSelect: () => void, on: boolean): MenuEntry => (
    { kind: 'item', id: `more-${t}`, label: PANEL_MENU.tabLabel[t], description: TOP_BAR.panelMore.what[t] ?? '', icon, checked: on, ...(t === 'diff' ? { keys: keysFor(KEY.diff) } : {}), onSelect });
  const on = (t: string): boolean => open && hasPane(panes.layout, t as never);
  const entries = (): MenuEntry[] => {
    const list: MenuEntry[] = [entry('diff', FileDiff, () => toggle('diff', on('diff')), on('diff'))];
    if (counts.total > 0 && chat) list.push(entry('agents', Bot, () => { if (on('agents')) panes.close('agents'); else { useAgentsMemory.getState().showAll(chat); panes.open('agents'); } }, on('agents')));
    if (master.master && !master.draft && width < MASTER_CHAT.master.panel.minWindow) list.push(entry('work', ClipboardList, () => toggle('work', on('work')), on('work')));
    if (!passive) list.push({ kind: 'separator', id: 'more-sep' }, { kind: 'item', id: 'more-host', label: hostLabel, description: TOP_BAR.panelMore.hostLine, icon: Server, onSelect: () => setHostOpen(true) });
    return list;
  };
  const moreLit = on('diff') || on('agents') || on('work');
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
                {/* ticket 1617: one signal, the count, in the Needs you ink (no dot beside it). The icon-only button below keeps the dot, it has no room for a number. */}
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
      <DropdownMenu label={TOP_BAR.panelMore.menuLabel} align="end" descriptions="inline" entries={menuOpen ? entries() : []} open={menuOpen} onOpenChange={setMenuOpen}
        trigger={(p) => labelled ? (
          <Button {...p} variant="quiet" size="sm" aria-label={TOP_BAR.panelMore.aria} data-testid="panel-more" data-lit={moreLit || undefined} className={cn('shrink-0 gap-1', moreLit ? 'text-foreground' : 'text-muted-foreground')}>
            <span>{TOP_BAR.panelMore.label}</span><ChevronDown aria-hidden />
          </Button>
        ) : (
          <IconButton {...p} size="md" variant="quiet" label={TOP_BAR.panelMore.aria} data-testid="panel-more" data-lit={moreLit || undefined}><Ellipsis aria-hidden /></IconButton>
        )} />
    </div>
  );
}
