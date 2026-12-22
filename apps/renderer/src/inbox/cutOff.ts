import { RESTART_RESUME } from '#config';
import type { RestartCutOff } from '@idx/protocol/schemas';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Session } from '../host/rpc';
import { useClient, useIdx } from '../store/context';
import { useCatchUp } from '../store/resync';

/**
 * ticket 1765: the one list of the person's own chats that a restart cut off. The host keeps the list (and what carried on); a row's outcome is read from the
 * chat in this window now, so a chat that works or is answered again leaves it at once, and a reason that arrives later shows without another read.
 */
export type CutOffItem = RestartCutOff['items'][number];
export interface CutOffRow { sessionId: string; was: 'working' | 'waiting'; outcome: CutOffItem['outcome']; held?: string | undefined; tasks?: CutOffItem['tasks'] | undefined }

/** Pure: the rows to show. A chat this window does not hold keeps the host's outcome; an archived chat or a settled one (no mark, not carried on by itself) is left out. */
export function cutOffRows(items: readonly CutOffItem[], sessions: Readonly<Record<string, Session | undefined>>): CutOffRow[] {
  const rows: CutOffRow[] = [];
  for (const i of items) {
    const s = sessions[i.sessionId];
    if (s?.archived) continue;
    if (i.outcome === 'carried' || !s) { rows.push({ sessionId: i.sessionId, was: i.was, outcome: i.outcome, held: i.held, tasks: i.tasks }); continue; }
    const mark = s.restartInterrupt;
    if (!mark) continue;
    if (i.was === 'waiting') rows.push({ sessionId: i.sessionId, was: i.was, outcome: 'asking', tasks: i.tasks });
    else if (mark.held) rows.push({ sessionId: i.sessionId, was: i.was, outcome: 'held', held: mark.held, tasks: i.tasks });
    else rows.push({ sessionId: i.sessionId, was: i.was, outcome: 'pending', tasks: i.tasks });
  }
  return rows;
}

/** The words of a row's outcome. */
export function outcomeText(r: Pick<CutOffRow, 'outcome' | 'held'>): string {
  const C = RESTART_RESUME.cutOff;
  if (r.outcome === 'carried') return C.outcome.carried;
  if (r.outcome === 'asking') return C.outcome.asking;
  if (r.outcome === 'held') return C.outcome.held(C.reasons[r.held ?? ''] ?? C.reasons.failed ?? '');
  return C.outcome.pending;
}

/** The time of the restart as a clock ("19:42"). */
export const clockOf = (at: number): string => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hour12: false });

/** The list from the host, read once and again whenever the host says it changed. Null until it answers. */
export function useCutOff(): { at: number | null; rows: CutOffRow[]; dismiss(sessionId?: string): void } {
  const client = useClient();
  const sessions = useIdx((s) => s.sessions);
  const [list, setList] = useState<RestartCutOff | null>(null);
  const live = useRef(true);
  const read = useCallback(() => {
    void Promise.resolve().then(() => client.call('restart.cutOff', {})).then((l) => { if (live.current && l && Array.isArray(l.items)) setList(l); }, () => undefined);
  }, [client]);
  useEffect(() => {
    live.current = true;
    read();
    const off = client.on('restart.cutOffChanged', () => { read(); });
    return () => { live.current = false; off(); };
  }, [client, read]);
  useCatchUp('cut-off', read);
  const dismiss = useCallback((sessionId?: string) => {
    // The row goes at once; the host stores it (and tells every window).
    setList((l) => (l ? { ...l, items: sessionId === undefined ? [] : l.items.filter((i) => i.sessionId !== sessionId) } : l));
    void Promise.resolve().then(() => client.call('restart.cutOffDismiss', sessionId === undefined ? {} : { sessionId })).catch(() => undefined);
  }, [client]);
  return { at: list?.at ?? null, rows: list ? cutOffRows(list.items, sessions) : [], dismiss };
}

/** The plain-words lines naming what the restart cut off inside a chat: helpers first, then background jobs (which read Ended, never Done). */
export function taskLines(tasks: CutOffRow['tasks']): string[] {
  const C = RESTART_RESUME.cutOff.tasks;
  const { maxNames } = RESTART_RESUME.cutTasks;
  const lines: string[] = [];
  const names = (kind: 'helper' | 'job') => (tasks ?? []).filter((t) => t.kind === kind).map((t) => t.name);
  const h = names('helper'); const j = names('job');
  if (h.length > 0) lines.push(C.helpers(h.slice(0, maxNames), Math.max(0, h.length - maxNames)));
  if (j.length > 0) lines.push(C.jobs(j.slice(0, maxNames), Math.max(0, j.length - maxNames)));
  return lines;
}
