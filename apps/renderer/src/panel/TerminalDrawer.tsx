import { keysFor, LAYOUT, RENDERER, TERMINAL } from '#config';
import { Maximize2, SquareTerminal, X } from 'lucide-react';
import { type RefObject, useEffect, useRef } from 'react';
import { basename } from '../lib/fileUrl';
import { formatShortcut } from '../lib/format';
import { useWindowSize } from '../lib/useWindowSize';
import { clamp, drawerBounds } from '../shell/layout';
import { useActions, useIdx } from '../store/context';
import { projectLabel } from '../store/selectors';
import { useTerminalRegistry } from '../terminal';
import { TerminalView } from '../terminal/TerminalView';
import { IconButton, ResizeHandle, Tooltip, useEnterMotion } from '../ui';
import { cn } from '../lib/cn';
import { moveFocus } from '../ui/focusPolicy';
import { RetryIcon } from '../ui/icons';

/**
 * Decision D5: a short terminal under the chat for quick commands (⌃`), in the session's project folder. The chat
 * keeps its width; the right panel's Terminal stays for long jobs (⤢ moves this one there). Same `TerminalView` and
 * PTY registry as the panel. Esc belongs to the shell (vim, fzf, less, Claude's TUI); ⌃` again hides the drawer and
 * returns to the composer, ⌘L (composer.focus) goes back to the composer leaving it open. The height is dragged by
 * the top edge and saved per window.
 */
export function TerminalDrawer() {
  const open = useIdx((s) => s.drawer.open);
  const height = useIdx((s) => s.drawer.height);
  const projectId = useIdx((s) => s.activeProjectId);
  const cwd = useIdx((s) => (s.activeProjectId ? s.projects[s.activeProjectId]?.path ?? '' : ''));
  // ticket 59: the project's (or quick chat's) name, never its folder's id-like basename ("chat-kqn55y").
  const name = useIdx((s) => (s.activeProjectId ? projectLabel(s.projects[s.activeProjectId]) : '')) || basename(cwd) || 'Terminal';
  const terminalId = useIdx((s) => (s.activeProjectId ? s.drawerTerminals[s.activeProjectId] : undefined));
  const actions = useActions();
  const { height: windowHeight } = useWindowSize();
  const root = useRef<HTMLDivElement>(null);
  const shown = open && projectId !== null && cwd !== '';
  // A project switched to while the drawer is open gets its own shell (each in its own folder).
  useEffect(() => { if (shown && !terminalId && projectId) actions.ensureDrawerTerminal(projectId); }, [shown, terminalId, projectId, actions]);
  // Opening hands the keyboard to the shell once xterm has mounted its input.
  useEffect(() => {
    const el = root.current;
    if (!shown || !el) return;
    const focus = () => { const t = el.querySelector('textarea'); if (t) { moveFocus(t); return true; } return false; };
    if (focus()) return;
    const mo = new MutationObserver(() => { if (focus()) mo.disconnect(); });
    mo.observe(el, { childList: true, subtree: true });
    return () => mo.disconnect();
  }, [shown, terminalId]);
  if (!shown || !projectId || !terminalId) return null;
  return <DrawerBody rootRef={root} projectId={projectId} terminalId={terminalId} cwd={cwd} name={name} height={height} windowHeight={windowHeight} />;
}

/** Mounted per open, so the enter motion (ticket 61: rises from the bottom edge, transform + opacity) plays on ⌃` only. */
function DrawerBody({ rootRef: root, projectId, terminalId, cwd, name, height, windowHeight }:
  { rootRef: RefObject<HTMLDivElement | null>; projectId: string; terminalId: string; cwd: string; name: string; height: number; windowHeight: number }) {
  const actions = useActions();
  const registry = useTerminalRegistry();
  const enter = useEnterMotion('animate-drawer-in');
  const b = drawerBounds(windowHeight);
  const h = clamp(height, b);
  return (
    <div ref={root} role="region" aria-label="Terminal drawer" data-close-pane="drawer" data-testid="terminal-drawer" style={{ height: h }}
      className={cn('relative flex shrink-0 flex-col border-t border-border bg-background', enter)}>
      <ResizeHandle orientation="horizontal" label="Resize terminal drawer" direction={-1} value={h} min={b.min} max={b.max}
        defaultValue={LAYOUT.drawer.default} onChange={actions.setDrawerHeight} onDragChange={actions.setResizing}
        className="absolute inset-x-0 top-0 layer-sticky -translate-y-1/2" />
      <div className="flex min-h-control-sm shrink-0 items-center gap-1 px-2">
        <SquareTerminal aria-hidden className="size-icon-sm shrink-0 text-muted-foreground" />
        <span className="min-w-0 truncate text-xs font-medium text-foreground">{name}</span>
        <span className="ml-auto min-w-0 truncate text-xs text-muted-foreground">{formatShortcut(keysFor('drawer.toggle'))} to hide · {formatShortcut(keysFor('composer.focus'))} to the chat</span>
        <Tooltip label={TERMINAL.recovery.copy.hint}>
          <IconButton label={TERMINAL.recovery.copy.label} size="xs" variant="quiet" onClick={() => registry.redraw(terminalId)}><RetryIcon /></IconButton>
        </Tooltip>
        <Tooltip label="Move to the right panel">
          <IconButton label="Move terminal to the right panel" size="xs" variant="quiet" onClick={() => actions.moveDrawerToPanel()}><Maximize2 /></IconButton>
        </Tooltip>
        <Tooltip label="Hide" keys={keysFor('drawer.toggle')}>
          <IconButton label="Hide terminal drawer" size="xs" variant="quiet" onClick={() => actions.toggleDrawer()}><X /></IconButton>
        </Tooltip>
      </div>
      <div className="relative min-h-0 flex-1 bg-well px-2 pb-1">
        <TerminalView key={terminalId} terminalId={terminalId} open={{ projectId, cwd, ...RENDERER.terminalInitial }} visible />
      </div>
    </div>
  );
}
