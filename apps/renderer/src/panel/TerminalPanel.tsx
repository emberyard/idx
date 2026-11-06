import { Bot, Plus, RefreshCw, SquareTerminal, X } from 'lucide-react';
import { useRegisterPopOut } from './panelPopOut';
import type { View } from '../host/rpc';
import { poppedElsewhere, projectLabel } from '../store/selectors';
import { useShallow } from 'zustand/react/shallow';
import type { IdxState } from '../store/store';
import { PoppedOutStub } from '../views/PoppedOutStub';
import { type ComponentProps, useEffect, useRef, useState } from 'react';
import { CLOSE_MANY, GEMINI_CLI, keysFor, LIST_CAPS, RENDERER, TERMINAL } from '#config';
import { splitTabs, TabOverflowMenu } from '../ui/TabOverflow';
import { cn } from '../lib/cn';
import { basename } from '../lib/fileUrl';
import { useActions, useClient, useIdx } from '../store/context';
import { type PanelCloseResult, registerPanelCloser } from '../store/closeFocused';
import { Dialog } from '../ui/Dialog';
import { BrandIcon } from '../ui/BrandIcon';
import { EMPTY_TERMINALS, type TerminalTab } from '../store/store';
import { TerminalView, useTerminalRegistry } from '../terminal';
import { Button, DropdownMenu, EmptyState, IconButton, type MenuEntry, menuModel, Tooltip } from '../ui';
import { rovingTab } from '../ui/tablist';
import { askCloseTerminals } from '../openNow/closeMany';
import { usePrefs } from '../theme/prefs';

/** ticket 541: the newest "Show" request this window has applied (a panel mounted later does not jump to an old one). */
let appliedSelect = 0;

type OpenSpec = ComponentProps<typeof TerminalView>['open'];

/** A handoff / sign-in tab is named after the CLI it runs (Gemini parity: Gemini chats hand off to `gemini`). */
function cliLabel(launch: TerminalTab['launch'], kindOf: (sessionId: string) => string | undefined): string | null {
  if (launch?.type === 'claude-handoff') return kindOf(launch.sessionId) === 'gemini' ? 'Gemini' : 'Claude';
  if (launch?.type === 'command') return basename(launch.file) === GEMINI_CLI.binaryName ? 'Gemini' : 'Claude';
  if (launch?.type === 'account-login') return launch.logout ? 'Sign out' : 'Sign in';
  return null;
}

/**
 * The project's name for a shell ("proj-greet"; a quick chat's title, never its folder id like "chat-kqn55y", ticket 59),
 * "Claude" / "Gemini" for a chat handoff; repeats get " 2", " 3"…
 */
export function terminalLabels(tabs: readonly TerminalTab[], projectName: string, kindOf: (sessionId: string) => string | undefined = () => undefined): string[] {
  const seen = new Map<string, number>();
  return tabs.map((t) => {
    const name = cliLabel(t.launch, kindOf) ?? (projectName.trim() || 'Shell');
    const n = (seen.get(name) ?? 0) + 1;
    seen.set(name, n);
    return n === 1 ? name : `${name} ${n}`;
  });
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
  const [active, setActive] = useState<string | null>(null);
  // ticket 541: "Show" on a Run / Paste note selects the tab that got the text.
  const select = useIdx((s) => s.terminalSelect);
  useEffect(() => {
    if (!select || select.nonce <= appliedSelect || !tabs.some((t) => t.id === select.id)) return;
    appliedSelect = select.nonce;
    setActive(select.id);
  }, [select]); // eslint-disable-line react-hooks/exhaustive-deps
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
  // ticket 639: the panel header's Pop out acts on the terminal tab in front (the one-row ⋯ "Terminal actions" is gone).
  useRegisterPopOut('terminal', currentTab && !popped[currentTab.id]
    ? () => void actions.popOut({ kind: 'terminal', projectId, ref: { terminalId: currentTab.id, ...(currentTab.launch ? { launch: currentTab.launch } : {}) } }) : null);
  const client = useClient();
  // ticket 53: closing a tab whose shell runs a command (npm, a server, a build) asks first; closing stops it.
  const [ask, setAsk] = useState<{ id: string; label: string; command: string; closePanel: boolean } | null>(null);
  const closeBtn = useRef<HTMLButtonElement>(null);
  const doClose = (id: string, closePanel: boolean) => {
    actions.closeTerminal(projectId, id);
    registry.dispose(id);
    actions.noteClosed({ kind: 'terminal', projectId });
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
      <div className="flex items-center justify-end gap-2 p-4">
        <Button variant="outline" onClick={() => setAsk(null)}>Cancel</Button>
        <Button ref={closeBtn} onClick={() => { const a = ask; setAsk(null); if (a) doClose(a.id, a.closePanel); }}>Close terminal</Button>
      </div>
    </Dialog>
  );
  // ticket 598: right-click a terminal tab: Close / Close other terminals / Close all terminals (the last two ask first, with the count).
  const [tabMenu, setTabMenu] = useState<string | null>(null);
  const tabMenuAnchor = useRef<HTMLElement | null>(null);
  const tabMenuEntries: MenuEntry[] = tabMenu ? menuModel([
    { kind: 'item', id: 'close', label: CLOSE_MANY.copy.closeTerminal, onSelect: () => void requestClose(tabMenu, false) },
    { kind: 'item', id: 'close-others', label: CLOSE_MANY.copy.closeOtherTerminals, disabled: tabs.length < 2, onSelect: () => void askCloseTerminals(client, projectId, tabs.filter((t) => t.id !== tabMenu).map((t) => t.id)) },
    { kind: 'item', id: 'close-all', label: CLOSE_MANY.copy.closeAllTerminals, onSelect: () => void askCloseTerminals(client, projectId, tabs.map((t) => t.id)) },
  ]) : [];
  // ticket 76: many terminals = the first few as tabs (the current one always among them) and the rest in "N more".
  const strip = splitTabs(tabs.map((tab, i) => ({ id: tab.id, tab, i })), current, LIST_CAPS.tabStrip);

  if (tabs.length === 0 || !current) {
    return (
      <>
        <EmptyState icon={SquareTerminal} title="No terminal yet" description="Opens in the project folder. A Claude terminal is the quieter button."
          action={<div className="flex flex-col items-center gap-2">
            <Button size="sm" onClick={() => void actions.openTerminal()}>New terminal</Button>
            <Button size="sm" variant="ghost" onClick={() => void actions.startClaudeTerminal()}>New Claude terminal</Button>
          </div>} />
        {confirmDialog}
      </>
    );
  }
  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex items-center gap-1 overflow-x-auto px-2 py-1">
      <div role="tablist" aria-label="Terminals" className="flex min-w-0 items-center gap-1"
        onKeyDown={(e) => {
          const next = rovingTab(e.nativeEvent);
          if (!next) return;
          const id = next.getAttribute('data-tab-id');
          if (id) setActive(id);
          next.focus();
        }}>
        {strip.visible.map(({ tab: t, i }) => (
          <div key={t.id} className={cn('flex h-control-xs shrink-0 items-center rounded-md text-xs', t.id === current ? 'bg-hover text-foreground' : 'text-muted-foreground')}>
            <button type="button" role="tab" id={`terminal-tab-${t.id}`} aria-controls={`terminal-panel-${t.id}`} tabIndex={t.id === current ? 0 : -1} data-tab-id={t.id} aria-selected={t.id === current} onClick={() => setActive(t.id)} className="idx-tab inline-flex h-full items-center gap-1 px-2"
              onContextMenu={(e) => { e.preventDefault(); tabMenuAnchor.current = e.currentTarget; setTabMenu(t.id); }}><BrandIcon id="terminal" size="icon-status" />{labels[i]}</button>
            <IconButton label={`Close ${labels[i]}`} tabIndex={-1} size="xs" variant="ghost-muted" onClick={() => void requestClose(t.id, false)}><X /></IconButton>
          </div>
        ))}
      </div>
        <TabOverflowMenu label="More terminals" tabs={strip.overflow.map(({ id, i }) => ({ id, label: labels[i] ?? '' }))} onSelect={setActive} />
        <IconButton label="New terminal tab" size="xs" variant="ghost-muted" onClick={() => void actions.openTerminal()}><Plus /></IconButton>
        {/* ticket 115: one click: a Claude chat running the real CLI, in the chat column (⌥⌘T). */}
        <Tooltip label="New Claude chat in a terminal" keys={keysFor('claude.terminal')}>
          <IconButton label="New Claude chat in a terminal" size="xs" variant="ghost-muted" onClick={() => void actions.startClaudeTerminal()}><Bot /></IconButton>
        </Tooltip>
        <div className="flex-1" />
        {currentTab && !popped[currentTab.id] ? (
          <Tooltip label={TERMINAL.recovery.copy.hint}>
            <IconButton label={TERMINAL.recovery.copy.label} size="xs" variant="ghost-muted" onClick={() => registry.redraw(currentTab.id)}><RefreshCw /></IconButton>
          </Tooltip>
        ) : null}
      </div>
      {tabMenu ? <DropdownMenu label={CLOSE_MANY.copy.terminalMenu} entries={tabMenuEntries} anchorRef={tabMenuAnchor} open onOpenChange={(o) => { if (!o) setTabMenu(null); }} /> : null}
      <div className="relative min-h-0 flex-1">
        {tabs.map((t) => {
          // ticket 69: a tab from before a relaunch never runs its launch again by itself (the host offers it instead).
          const open: OpenSpec = { projectId, cwd, ...RENDERER.terminalInitial, ...(t.launch ? { launch: t.launch } : {}), ...(t.restored ? { restore: true } : {}) };
          return (
            <div key={t.id} role="tabpanel" id={`terminal-panel-${t.id}`} aria-labelledby={`terminal-tab-${t.id}`} hidden={t.id !== current} className={cn('absolute inset-0 flex flex-col', popped[t.id] ? 'bg-background' : 'bg-well p-3')}>
              {popped[t.id] ? <PoppedOutStub view={popped[t.id]!} /> : <TerminalView terminalId={t.id} open={open} visible={t.id === current} autoResume={autoResume} />}
            </div>
          );
        })}
      </div>
      {confirmDialog}
    </div>
  );
}
