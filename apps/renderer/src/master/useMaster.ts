import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useEffect, useState } from 'react';
import { leadIdOf, useNestRev } from '../sidebar/nest';
import { masterIdOf } from './masterId';
export { masterIdOf };
import type { Session, WorkCounts, WorkRow } from '../host/rpc';
import { useChatSessionId } from '../store/chatScope';
import { useClientOr, useIdx } from '../store/context';
import { useLab } from '../store/labs';

/**
 * ticket 1587 slice 2: the master chat in the window. Everything here is Off when Labs `master.chat` is Off (the UI is then exactly today's).
 * The counts and rows are the host's (`work.counts`, `work.list`); this window never counts items itself.
 */
export const useMasterOn = (): boolean => useLab(MASTER_CHAT.labId).allows();

/** A master chat is hidden from the project's chat lists (it has its own row) only while the switch is On. */
export const isMasterShown = (s: Pick<Session, 'role'> | undefined, on: boolean): boolean => on && s?.role === 'master';

export const useMasterId = (projectId: string): string | null => useIdx((s) => masterIdOf(s.sessions, projectId));

/** What the chat in front is: a master chat (existing, or the draft that will become one) and the agent it runs on. */
export function useMasterHere(): { master: boolean; draft: boolean; kind: string | null; projectId: string | null } {
  const on = useMasterOn();
  const sessionId = useChatSessionId();
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionRole = useIdx((s) => (sessionId ? s.sessions[sessionId]?.role : undefined));
  const sessionKind = useIdx((s) => (sessionId ? s.sessions[sessionId]?.kind : undefined));
  const pending = useIdx((s) => s.masterPending !== null && s.masterPending.projectId === s.activeProjectId);
  const draftKind = useIdx((s) => s.profiles.find((p) => p.id === s.draft.profileId)?.provider);
  if (!on) return { master: false, draft: false, kind: null, projectId };
  if (sessionId) return { master: sessionRole === 'master', draft: false, kind: sessionKind ?? null, projectId };
  return { master: pending, draft: pending, kind: pending ? draftKind ?? 'claude' : null, projectId };
}

/** The open and needs-you counts of a project, from the host, refreshed on `work.changed`. Null until read, and while the switch is Off. */
export function useWorkCounts(projectId: string | null, enabled = true, withChats = false): WorkCounts | null {
  const client = useClientOr();
  const [counts, setCounts] = useState<WorkCounts | null>(null);
  useEffect(() => {
    if (!client || !enabled || !projectId) { setCounts(null); return undefined; }
    let alive = true;
    const read = (): void => { void client.call('work.counts', { projectId, ...(withChats ? { withChats: true } : {}) }).then((c) => { if (alive) setCounts(c); }, () => { if (alive) setCounts(null); }); };
    read();
    const off = client.on('work.changed', read);
    // Chats on no work item change without a work event: read again now and then (bounded, never per event).
    const poll = withChats ? window.setInterval(read, MASTER_CHAT.refreshMs) : null;
    return () => { alive = false; off(); if (poll !== null) window.clearInterval(poll); };
  }, [client, projectId, enabled, withChats]);
  return counts;
}

/** The project's work rows (closed ones too), from the host, refreshed on `work.changed`. `null` = not read; `'failed'` = the host did not answer. */
export function useWorkRows(projectId: string | null, enabled = true, withChats = false): WorkRow[] | 'failed' | null {
  const client = useClientOr();
  const [rows, setRows] = useState<WorkRow[] | 'failed' | null>(null);
  useEffect(() => {
    if (!client || !enabled || !projectId) { setRows(null); return undefined; }
    let alive = true;
    const read = (): void => { void client.call('work.list', { projectId, includeDone: true, ...(withChats ? { withChats: true } : {}) }).then((r) => { if (alive) setRows(r); }, () => { if (alive) setRows('failed'); }); };
    read();
    const off = client.on('work.changed', read);
    const poll = withChats ? window.setInterval(read, MASTER_CHAT.refreshMs) : null;
    return () => { alive = false; off(); if (poll !== null) window.clearInterval(poll); };
  }, [client, projectId, enabled, withChats]);
  return rows;
}

/**
 * The crumb of a worker started by a master: the master chat that handed it out (the host's worker link, `leadIdOf`) and the title of the work
 * item it owns. Null for any other chat, and while the switch is Off. `itemTitle` is null until the master has added the item.
 */
export function useMasterCrumb(sessionId: string | null, projectId: string | null): { masterId: string; itemTitle: string | null } | null {
  const on = useMasterOn();
  useNestRev();
  const masterId = sessionId ? leadIdOf(sessionId) ?? null : null;
  const isMasterLead = useIdx((s) => (masterId ? s.sessions[masterId]?.role === 'master' : false));
  const shown = on && masterId !== null && isMasterLead;
  const rows = useWorkRows(projectId, shown);
  if (!shown || masterId === null) return null;
  const item = Array.isArray(rows) ? rows.find((r) => r.owner?.sessionId === sessionId || r.chats.some((c) => c.sessionId === sessionId)) : undefined;
  return { masterId, itemTitle: item ? item.title : null };
}
