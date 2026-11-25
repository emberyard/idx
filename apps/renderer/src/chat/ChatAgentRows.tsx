import { CHAT_AGENTS, UNITS } from '#config';
import { BRAND_ICON_IDS, type BrandIconId } from '@idx/protocol/brand-icons';
import { SquareTerminal } from 'lucide-react';
import { useMemo, useState } from 'react';
import type { ChatAgentProc } from '../host/rpc';
import { preload } from '../host/preload';
import { formatAge, formatDuration } from '../lib/format';
import { cn } from '../lib/cn';
import { useActions } from '../store/context';
import { BrandIcon } from '../ui/BrandIcon';
import { Button, StopConfirm, Truncate, toast, useStopConfirm } from '../ui';
import { LogViewer, type LogSource } from '../settings/LogViewer';
import { chatAgentState } from './chatAgents';

/*
 * ticket 1399: one row per program the chat started on its own (a detached agent CLI or a job carrying the chat's id): its name (the prompt
 * start, else the folder), CLI mark, state (Working / Quiet for N min / Finished / Ended) and time, the last line of its STATUS.log, Open log
 * and Stop (one SIGTERM to that pid, after a confirm). Used by Details ▸ Agents in this chat and the background strip.
 * ticket 1421 (owner, 25 Nov): Open log shows the STATUS.log under the row in the app's own Logs view (read by the host, redacted; Refresh, Copy,
 * Show in Finder as the fallback) instead of handing a `.log` to the Mac's own app (Console).
 */
/** ticket 1421: which programs have their log open, kept per window, so a row rebuilt by a resize (Details side panel ↔ drawer) stays open. */
const openLogs = new Set<string>();

const isBrand = (id: string | undefined): id is BrandIconId => id !== undefined && (BRAND_ICON_IDS as readonly string[]).includes(id);

export function stateWords(p: ChatAgentProc, now: number): string {
  const { state, quietMs } = chatAgentState(p, now);
  const c = CHAT_AGENTS.copy;
  if (state === 'finished') return c.finished;
  if (state === 'ended') return c.ended;
  if (state === 'quiet') return c.quiet(Math.floor(quietMs / UNITS.minuteMs));
  return c.working;
}

function ChatAgentRow({ p, now }: { p: ChatAgentProc; now: number }) {
  const actions = useActions();
  const stop = useStopConfirm();
  const logKey = `${p.sessionId}:${p.pid}:${p.startedAt}`;
  const [logOpen, setLogOpenState] = useState(() => openLogs.has(logKey));
  const setLogOpen = (f: (o: boolean) => boolean) => setLogOpenState((o) => { const n = f(o); if (n) openLogs.add(logKey); else openLogs.delete(logKey); return n; });
  const statusPath = p.statusPath;
  const source = useMemo<LogSource | undefined>(() => (statusPath ? {
    key: `${p.sessionId}:${p.pid}:${statusPath}:${p.statusAt ?? 0}`,
    label: p.name,
    read: () => actions.readChatAgentLog(p.sessionId, p.pid),
    reveal: () => { void Promise.resolve().then(() => preload().revealInFinder(statusPath)).catch(() => {}); },
  } : undefined), [actions, p.sessionId, p.pid, p.name, statusPath, p.statusAt]);
  const { state } = chatAgentState(p, now);
  const ran = formatDuration(Math.max(0, (p.alive ? now : (p.endedAt ?? now)) - p.startedAt));
  const hover = CHAT_AGENTS.copy.hover(p.program, p.folder ?? null);
  const running = state === 'working' || state === 'quiet';
  return (
    <li data-chat-agent={p.pid} data-chat-agent-state={state} data-chat-agent-kind={p.kind} className="flex min-w-0 items-start gap-2.5 py-1 type-meta text-muted-foreground">
      <span aria-hidden className="mt-0.5 inline-grid size-icon shrink-0 place-items-center">
        {isBrand(p.cli) ? <BrandIcon id={p.cli} size="icon" /> : <SquareTerminal className="size-icon-sm" />}
      </span>
      <div className="flex min-w-0 flex-1 flex-col gap-0.5">
        {/* The name has the whole width (Details is narrow); state, time and the last status line share the second line. */}
        <Truncate text={p.name} full={hover} data-chat-agent-name className="min-w-0 text-foreground" />
        <span className="flex min-w-0 items-center gap-1.5">
          <span data-chat-agent-word className={cn('shrink-0 tabular-nums', running ? 'text-foreground' : 'text-subtle-foreground')}>{stateWords(p, now)}</span>
          <span className="shrink-0 tabular-nums">· {ran}</span>
          {p.statusLine ? (
            <Truncate text={`· ${p.statusLine}`} full={`${CHAT_AGENTS.copy.lastStatus}${p.statusAt !== undefined ? ` (${formatAge(Math.max(0, now - p.statusAt))})` : ''}: ${p.statusLine}`} data-chat-agent-status className="min-w-0 flex-1" />
          ) : !p.alive ? <Truncate text={`· ${CHAT_AGENTS.copy.endedNote}`} className="min-w-0 flex-1 text-subtle-foreground" /> : null}
        </span>
        {p.statusPath || p.alive ? (
          <span className="flex min-w-0 items-center gap-1">
            {p.statusPath ? <Button size="sm" variant="quiet" data-chat-agent-log aria-expanded={logOpen} onClick={() => setLogOpen((o) => !o)}>{logOpen ? CHAT_AGENTS.copy.hideLog : CHAT_AGENTS.copy.openLog}</Button> : null}
            {p.alive ? <Button ref={stop.trigger} size="sm" variant="quiet" data-chat-agent-stop aria-expanded={stop.asking} aria-label={`${CHAT_AGENTS.copy.stop} ${p.name}`} onClick={stop.ask}>{CHAT_AGENTS.copy.stopAsk}</Button> : null}
          </span>
        ) : null}
        {logOpen && source ? <div data-chat-agent-logview className="mt-1 min-w-0"><LogViewer source={source} /></div> : null}
        {stop.asking ? (
          <StopConfirm destructive initialFocus="cancel" question={CHAT_AGENTS.copy.confirmStop(p.name, ran)} onCancel={stop.close}
            onConfirm={() => { stop.close(); void actions.stopChatAgent(p.sessionId, p.pid).then((ok) => { toast(ok ? { title: CHAT_AGENTS.copy.stopped, tone: 'neutral' } : { title: CHAT_AGENTS.copy.notStopped, tone: 'error' }); }); }} />
        ) : null}
      </div>
    </li>
  );
}

/** Running first (oldest first), then the ones that ended. */
export function ChatAgentRows({ list, now, className }: { list: readonly ChatAgentProc[]; now: number; className?: string }) {
  if (list.length === 0) return null;
  const rows = [...list].sort((a, b) => Number(b.alive) - Number(a.alive) || a.startedAt - b.startedAt);
  return <ul data-chat-agents className={cn('flex flex-col', className)}>{rows.map((p) => <ChatAgentRow key={`${p.pid}:${p.startedAt}`} p={p} now={now} />)}</ul>;
}
