import { Plus, SquareTerminal, X } from 'lucide-react';
import { useRegisterPopOut } from './panelPopOut';
import type { View } from '../host/rpc';
import { poppedElsewhere, projectLabel } from '../store/selectors';
import { useShallow } from 'zustand/react/shallow';
import type { IdxState } from '../store/store';
import { PoppedOutStub } from '../views/PoppedOutStub';
import { type ComponentProps, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { CLOSE_MANY, keysFor, LIST_CAPS, RENDERER, TAB_CLOSE, TERMINAL, PANEL_EMPTY } from '#config';
import { splitTabs, TabOverflowMenu } from '../ui/TabOverflow';
import { cn } from '../lib/cn';
import { basename } from '../lib/fileUrl';
import { useActions, useClient, useIdx, useIdxStore } from '../store/context';
import { type PanelCloseResult, registerPanelCloser } from '../store/closeFocused';
import { Dialog } from '../ui/Dialog';
import { BrandIcon } from '../ui/BrandIcon';
import { EMPTY_TERMINALS, type TerminalTab } from '../store/store';
import { useTerminalRegistry } from '../terminal';
import { TerminalToolbar } from '../terminal/TerminalToolbar';
import { TerminalView } from '../terminal/TerminalView';
import { Button, DialogFooter, EmptyState, IconButton, toast, Tooltip } from '../ui';
import { useTabClose } from '../ui/TabCloseMenu';
import type { Actions } from '../store/actions';
import { rovingTab } from '../ui/tablist';
import { takeTerminalKeys } from '../ui/focusPolicy';
import { terminalInput } from '../terminal/terminalInput';
import { usePrefs } from '../theme/prefs';
import { terminalLabels } from './terminalLabels';
import { GroupTabs, useCloseGroupWhenEmpty, useGroup } from './GroupSlot';

/** ticket 541: the newest "Show" request this window has applied (a panel mounted later does not jump to an old one). */
let appliedSelect = 0;
/** ticket 1899: widths (px) in the tab row: the tools with their words or as icons, and the + (and ⋯ with several tabs) beside them. */
const HEADER_TOOLS = { words: 264, icons: 134 };
const HEADER_BUTTONS = { one: 36, many: 68 };

type OpenSpec = ComponentProps<typeof TerminalView>['open'];

/**
 * ticket 1374: the ONE way a terminal tab closes (×, ⌘W, the tab menu, Close others / to the right / all, ⌥⌘W): the store drops the tab, the
 * registry disposes its PTY (the shell ends), and ⌘⇧T can open a fresh one. Closing N tabs is N calls of this, never a stronger path.
 */
export function closeTerminalTab(actions: Pick<Actions, 'closeTerminal' | 'noteClosed'>, registry: { dispose(id: string): void }, projectId: string, id: string): void {
  actions.closeTerminal(projectId, id);
  registry.dispose(id);
  actions.noteClosed({ kind: 'terminal', projectId });
}

/**
 * Thin tabs wrapper over subsystem E's `TerminalView` (E owns xterm, fitting and PTY size).
 * Every tab stays mounted so its xterm survives tab switches; only the current one is visible.
 */
export function TerminalPanel({ projectId }: { projectId: string }) {
  // ticket 115: a chat's own terminal lives in the chat column, not here.
  const tabs = useIdx(useShallow((s: IdxState) => (s.terminals[projectId] ?? EMPTY_TERMINALS).filter((t) => t.inChat !== true)));
  const cwd = useIdx((s) => s.projects[projectId]?.path ?? '');
  const actions = useActions();
  const registry = useTerminalRegistry();
  const autoResume = usePrefs((p) => p.autoResumeClaude);
  // ticket 1917: a sign-in command that ends makes the set-up notices look again.
  const store = useIdxStore();
  const recheckClis = () => store.setState((s) => ({ claudeCheckNonce: s.claudeCheckNonce + 1 }));
  const [active, setActive] = useState<string | null>(null);
  // ticket 541: "Show" on a Run / Paste note selects the tab that got the text.
  const select = useIdx((s) => s.terminalSelect);
  useEffect(() => {
    if (!select || select.nonce <= appliedSelect || !tabs.some((t) => t.id === select.id)) return;
    appliedSelect = select.nonce;
    setActive(select.id);
  }, [select]); // eslint-disable-line react-hooks/exhaustive-deps
  // The last tab closed closes the group (a shell never leaves an empty room behind).
  useCloseGroupWhenEmpty(tabs.length);
  const current = tabs.some((t) => t.id === active) ? active : tabs.at(-1)?.id ?? null;
  const projectName = useIdx((s) => projectLabel(s.projects[projectId]));
  const sessions = useIdx((s) => s.sessions);
  const labels = terminalLabels(tabs, projectName || basename(cwd), (id) => sessions[id]?.kind);
  // ticket 7: a tab popped out into its own window is shown there only (one xterm per PTY: no resize ping-pong).
  const popped = useIdx(useShallow((s: IdxState) => {
    const out: Record<string, View> = {};
    for (const t of tabs) { const v = poppedElsewhere(s, { kind: 'terminal', projectId, ref: { terminalId: t.id } }); if (v) out[t.id] = v; }
    return out;
  }));
  const currentTab = tabs.find((t) => t.id === current);
  // ticket 2002: a terminal the person clicks takes the keyboard.
  const show = (id: string) => { setActive(id); takeTerminalKeys(terminalInput(id)); };
  // ticket 639: the panel header's Pop out acts on the terminal tab in front (the one-row ⋯ "Terminal actions" is gone).
  useRegisterPopOut('terminal', currentTab && !popped[currentTab.id]
    ? () => void actions.popOut({ kind: 'terminal', projectId, ref: { terminalId: currentTab.id, ...(currentTab.launch ? { launch: currentTab.launch } : {}) } }) : null);
  const client = useClient();
  // ticket 53: closing a tab whose shell runs a command (npm, a server, a build) asks first; closing stops it.
  const [ask, setAsk] = useState<{ id: string; label: string; command: string; closePanel: boolean } | null>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const doClose = (id: string, closePanel: boolean) => {
    closeTerminalTab(actions, registry, projectId, id);
    if (closePanel) { actions.closePanel(); actions.focusComposer(); }
  };
  /** × and ⌘W: `viaKey` closes the panel with its last tab (× leaves the empty panel, as before). */
  const requestClose = async (id: string, viaKey: boolean): Promise<PanelCloseResult> => {
    const last = tabs.length <= 1;
    const r = await client.call('terminal.foreground', { terminalId: id }).catch(() => null);
    if (r?.command) {
      setAsk({ id, label: labels[tabs.findIndex((t) => t.id === id)] ?? 'Terminal', command: r.command, closePanel: viaKey && last });
      return 'pending';
    }
    doClose(id, false);
    return last ? 'last' : 'closed';
  };
  const closeCurrent = useRef<() => Promise<PanelCloseResult>>(async () => 'none');
  // A tab popped out into its own window is closed there (⌘W in that window), never from here: the panel goes instead.
  closeCurrent.current = async () => (current && !popped[current] ? requestClose(current, true) : 'none');
  useEffect(() => registerPanelCloser('terminal', () => closeCurrent.current()), []);
  const confirmDialog = (
    <Dialog open={ask !== null} onOpenChange={(o) => { if (!o) setAsk(null); }} initialFocusRef={closeBtn}
      title={`Close ${ask?.label ?? 'terminal'}?`}
      description={`${ask?.command ?? 'A command'} is still running in this terminal. Closing the tab stops it.`}>
      <DialogFooter>
        <Button variant="secondary" onClick={() => setAsk(null)}>Cancel</Button>
        <Button variant="primary" ref={closeBtn} onClick={() => { const a = ask; setAsk(null); if (a) doClose(a.id, a.closePanel); }}>Close terminal</Button>
      </DialogFooter>
    </Dialog>
  );
  // ticket 1374 (598): the shared tab closing actions: right-click, the ⋯ control, middle click, ⌥⌘W. Closing many asks once only when a command
  // would stop (the single close's rule, counted); otherwise it is immediate. Undo opens fresh shells in the same folder.
  const tabClose = useTabClose({
    tabs, front: current, noun: TAB_CLOSE.copy.terminalNoun, closeKeys: keysFor('close.focused'), moreTestId: 'terminal-tabs-more',
    closeOne: (id) => void requestClose(id, false),
    loses: (id) => client.call('terminal.foreground', { terminalId: id }).then((r) => !!r?.command),
    lossNote: TAB_CLOSE.copy.terminalsRunning,
    closeMany: (ids) => {
      for (const id of ids) closeTerminalTab(actions, registry, projectId, id);
      toast({ title: CLOSE_MANY.copy.closedTerminals(ids.length), action: { label: CLOSE_MANY.copy.undo, onClick: () => { for (let i = 0; i < ids.length; i++) void actions.openTerminalIn(projectId); } } });
    },
  });
  // ticket 76: many terminals = the first few as tabs (the current one always among them) and the rest in "N more".
  const strip = splitTabs(tabs.map((tab, i) => ({ id: tab.id, tab, i })), current, LIST_CAPS.tabStrip);

  // ticket 1899: the terminal's tools sit at the right of the tab row, with words or as icons; where the tabs would be squeezed they keep a strip of their own.
  const slot = useGroup()?.slot ?? null;
  const [place, setPlace] = useState<'strip' | 'header' | 'header-icons'>('strip');
  const tablistRef = useRef<HTMLDivElement>(null);
  const tabNames = labels.join('\n');
  useLayoutEffect(() => {
    const list = tablistRef.current;
    if (!slot || !list || typeof ResizeObserver === 'undefined') { setPlace('strip'); return undefined; }
    const measure = () => {
      const free = slot.clientWidth - list.scrollWidth - (tabs.length > 1 ? HEADER_BUTTONS.many : HEADER_BUTTONS.one);
      setPlace(free >= HEADER_TOOLS.words ? 'header' : free >= HEADER_TOOLS.icons ? 'header-icons' : 'strip');
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(slot);
    ro.observe(list);
    return () => ro.disconnect();
  }, [slot, tabNames]);
  const tools = currentTab && !popped[currentTab.id] ? <TerminalToolbar terminalId={currentTab.id} ready place={place} /> : null;

  if (tabs.length === 0 || !current) {
    return (
      <>
        {/* ticket 1247 r2: one sentence, one main action. ticket 1207: a Claude chat in a terminal stays one click from here (quiet second
            button, as in the tab row); without it a fresh project had no visible way to start one (⌥⌘T only). */}
        <EmptyState variant="page" icon={SquareTerminal} title={PANEL_EMPTY.terminal.title} description={PANEL_EMPTY.terminal.body}
          action={<div data-testid="terminal-empty-actions" className="flex flex-wrap items-center justify-center gap-2">
            <Button size="sm" variant="primary" data-testid="terminal-empty-new" onClick={() => void actions.openTerminal()}>{PANEL_EMPTY.terminal.action}</Button>
            <Tooltip label={PANEL_EMPTY.terminal.claude} keys={keysFor('claude.terminal')}>
              <Button size="sm" variant="secondary" data-testid="terminal-empty-claude" onClick={() => void actions.startClaudeTerminal()}>{PANEL_EMPTY.terminal.claude}</Button>
            </Tooltip>
          </div>} />
        {confirmDialog}
      </>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-tab-close-scope={tabClose.scope}>
      <GroupTabs>
        <div ref={tablistRef} role="tablist" aria-label="Terminals" className="flex min-w-0 items-center gap-1 overflow-x-auto" {...tabClose.stripProps}
          onKeyDown={(e) => {
            tabClose.stripProps.onKeyDown(e);
            if (e.defaultPrevented) return;
            const next = rovingTab(e.nativeEvent);
            if (!next) return;
            const id = next.getAttribute('data-tab-id');
            if (id) setActive(id);
            next.focus();
          }}>
          {strip.visible.map(({ tab: t, i }) => (
            <div key={t.id} data-terminal-tab={t.id} {...tabClose.tabAttrs(t.id)} className={cn('flex h-7 shrink-0 items-center rounded-md pl-1 text-sm', t.id === current ? 'bg-overlay-selected text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              <button type="button" role="tab" id={`terminal-tab-${t.id}`} aria-controls={`terminal-panel-${t.id}`} tabIndex={t.id === current ? 0 : -1} data-tab-id={t.id} aria-selected={t.id === current} onClick={() => show(t.id)} className="idx-tab inline-flex h-full items-center gap-1 px-2">{labels[i]}</button>
              <IconButton label={`Close ${labels[i]}`} tabIndex={-1} size="xs" variant="quiet" data-tab-close={t.id} onClick={() => void requestClose(t.id, false)}><X /></IconButton>
            </div>
          ))}
        </div>
        <TabOverflowMenu label="More terminals" tabs={strip.overflow.map(({ id, i }) => ({ id, label: labels[i] ?? '' }))} onSelect={show} />
        {tabClose.more}
        <Tooltip label="New terminal tab"><IconButton label="New terminal tab" size="sm" variant="quiet" onClick={() => void actions.openTerminal()}><Plus /></IconButton></Tooltip>
        {place !== 'strip' ? tools : null}
      </GroupTabs>
      {place === 'strip' && tools ? <div className="px-2 py-1">{tools}</div> : null}
      {tabClose.overlay}
      <div className="relative min-h-0 flex-1">
        {tabs.map((t) => {
          // ticket 69: a tab from before a relaunch never runs its launch again by itself (the host offers it instead).
          const open: OpenSpec = { projectId, cwd, ...RENDERER.terminalInitial, ...(t.launch ? { launch: t.launch } : {}), ...(t.restored ? { restore: true } : {}) };
          return (
            <div key={t.id} role="tabpanel" id={`terminal-panel-${t.id}`} aria-labelledby={`terminal-tab-${t.id}`} hidden={t.id !== current} className={cn('absolute inset-0 flex flex-col', popped[t.id] ? 'bg-background' : 'bg-well p-3')}>
              {popped[t.id] ? <PoppedOutStub view={popped[t.id]!} /> : <TerminalView terminalId={t.id} open={open} visible={t.id === current} autoResume={autoResume} toolbar={false}
                onExit={t.launch?.type === 'command' || t.launch?.type === 'account-login' ? recheckClis : undefined} />}
            </div>
          );
        })}
      </div>
      {confirmDialog}
    </div>
  );
}
