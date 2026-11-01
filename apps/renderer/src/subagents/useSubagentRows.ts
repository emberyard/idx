import { DETAILS, SUBAGENT_BOARD } from '#config';
import { useEffect, useRef, useState } from 'react';
import type { Message } from '../host/rpc';
import { useIdx } from '../store/context';
import { EMPTY_MESSAGES } from '../store/store';
import { runningWorkCount } from '../chat/jobs';
import { hasSubagentWork, stateSignature, subagentRows, type SubagentRow } from './rows';

/** `running` is the chat's one running count (`runningWorkCount`), the same number the header chip and the Background work list show. */
export interface RowsSnapshot { rows: SubagentRow[]; at: number; running: number }
const EMPTY: SubagentRow[] = [];

function take(messages: readonly Message[], working: boolean): RowsSnapshot {
  const at = Date.now();
  return hasSubagentWork(messages) ? { rows: subagentRows(messages, working, at), at, running: runningWorkCount(messages, working) } : { rows: EMPTY, at, running: 0 };
}
/** A row's first real progress line (it had none, or only the placeholder) shows at once; only later lines wait for the minute. */
const gainedLine = (next: readonly SubagentRow[], was: readonly SubagentRow[]): boolean => next.some((r) => {
  if (!r.lastLine || r.lastLine === DETAILS.copy.workerRunningBackground) return false;
  const w = was.find((x) => x.key === r.key);
  return !w || !w.lastLine || w.lastLine === DETAILS.copy.workerRunningBackground;
});
const lines = (rows: readonly SubagentRow[]): string => rows.map((r) => `${r.key}|${r.lastLine ?? ''}`).join('\n');

/**
 * ticket 704: the chat's sub-agent rows, calm. The transcript is read once shortly after a burst of messages (`settleMs`), never per streamed
 * word. A change of state (a row appears, ends or fails) shows at once; the last lines refresh at most once per `refreshMs`.
 */
export function useSubagentRows(sessionId: string): RowsSnapshot {
  const messages = useIdx((s) => s.messages[sessionId] ?? EMPTY_MESSAGES);
  const working = useIdx((s) => s.sessions[sessionId]?.status === 'working');
  const [snap, setSnap] = useState<RowsSnapshot>(() => take(messages, working));
  const latest = useRef({ messages, working });
  latest.current = { messages, working };
  const shown = useRef(snap);
  const settle = useRef<ReturnType<typeof setTimeout> | null>(null);
  const trail = useRef<ReturnType<typeof setTimeout> | null>(null);
  const publish = (next: RowsSnapshot) => { shown.current = next; setSnap(next); };
  const run = () => {
    settle.current = null;
    const next = take(latest.current.messages, latest.current.working);
    const was = shown.current;
    if (stateSignature(next.rows) !== stateSignature(was.rows) || next.running !== was.running) { if (trail.current) { clearTimeout(trail.current); trail.current = null; } publish(next); return; }
    if (lines(next.rows) === lines(was.rows)) return;
    if (gainedLine(next.rows, was.rows)) { publish(next); return; }
    const wait = was.at + SUBAGENT_BOARD.refreshMs - next.at;
    if (wait <= 0) { publish(next); return; }
    if (!trail.current) trail.current = setTimeout(() => { trail.current = null; publish(take(latest.current.messages, latest.current.working)); }, wait);
  };
  useEffect(() => {
    if (!settle.current) settle.current = setTimeout(run, SUBAGENT_BOARD.settleMs);
  }, [messages, working]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => () => { if (settle.current) clearTimeout(settle.current); if (trail.current) clearTimeout(trail.current); }, []);
  return snap;
}
