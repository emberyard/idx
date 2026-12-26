import { MASTER_CHAT } from '@idx/protocol/config-master';
import { useEffect, useState } from 'react';
import { leadIdOf, useNestRev } from '../sidebar/nest';
import { appMasterIdOf, masterIdOf } from './masterId';
export { appMasterIdOf, masterIdOf };
import type { AsksList, DecisionRow, Session, WorkCounts, WorkCountsRow, WorkRow } from '../host/rpc';
import type { WorkUpdate } from '@idx/protocol/schemas';
import { useChatSessionId } from '../store/chatScope';
import { useClientOr, useIdx } from '../store/context';
import { useLab } from '../store/labs';
import { useResync } from '../store/resync';

/**
 * ticket 1587 slice 2: the master chat in the window. Everything here is Off when Labs `master.chat` is Off (the UI is then exactly today's).
 * The counts and rows are the host's (`work.counts`, `work.list`); this window never counts items itself.
 */
export const useMasterOn = (): boolean => useLab(MASTER_CHAT.labId).allows();

/**
 * Ticket 1587: chats on no work item change without a work event, so a count or a row list that includes them also looks again when a chat's
 * state or attention changes (debounced, `MASTER_CHAT.chatChangeDebounceMs`). The slow timer stays as the fallback. Returns the unsubscribe.
 */
function onChatChange(client: NonNullable<ReturnType<typeof useClientOr>>, read: () => void): () => void {
  let t: number | null = null;
  const later = (): void => { if (t !== null) window.clearTimeout(t); t = window.setTimeout(() => { t = null; read(); }, MASTER_CHAT.chatChangeDebounceMs); };
  const a = client.on('session.event', (e) => { if (e.type === 'status' || e.type === 'session') later(); });
  const b = client.on('attention.changed', later);
  return () => { a(); b(); if (t !== null) window.clearTimeout(t); };
}

/** A master chat is hidden from the project's chat lists (it has its own row) only while the switch is On. */
export const isMasterShown = (s: Pick<Session, 'role'> | undefined, on: boolean): boolean => on && s?.role === 'master';

export const useAppMasterId = (): string | null => useIdx((s) => appMasterIdOf(s.sessions));

/** Slice 4: the open and needs-you counts of every project together (`work.counts` with no project), from the host. */
export function useWorkCountsAll(enabled = true): WorkCounts | null {
  const client = useClientOr();
  const [counts, setCounts] = useState<WorkCounts | null>(null);
  const sync = useResync('work-counts');
  useEffect(() => {
    if (!client || !enabled) { setCounts(null); return undefined; }
    let alive = true;
    let seq = 0; // ticket 1611: only the newest answer counts (the 20 s read and the event read overlap; a slow old answer must not overwrite a newer one)
    const read = (): void => { const mine = ++seq; void client.call('work.counts', { withChats: true }).then((c) => { if (alive && mine === seq) setCounts(c); }, () => { if (alive && mine === seq) setCounts(null); }); };
    read();
    const off = client.on('work.changed', read);
    const offChats = onChatChange(client, read);
    const poll = window.setInterval(read, MASTER_CHAT.refreshMs); // fallback only
    return () => { alive = false; off(); offChats(); window.clearInterval(poll); };
  }, [client, enabled, sync]);
  return counts;
}

/** Slice 4: the host's per-project counts for the Home cards (`work.countsByProject`, the one function), refreshed on `work.changed`. Null until read, and while the switch is Off. */
export function useWorkCountsByProject(enabled = true): WorkCountsRow[] | null {
  const client = useClientOr();
  const [rows, setRows] = useState<WorkCountsRow[] | null>(null);
  const sync = useResync('work-counts-by-project');
  useEffect(() => {
    if (!client || !enabled) { setRows(null); return undefined; }
    let alive = true;
    let seq = 0; // ticket 1611: only the newest answer counts (the 20 s read and the event read overlap; a slow old answer must not overwrite a newer one)
    const read = (): void => { const mine = ++seq; void client.call('work.countsByProject', {}).then((r) => { if (alive && mine === seq) setRows(r); }, () => { if (alive && mine === seq) setRows(null); }); };
    read();
    const off = client.on('work.changed', read);
    const offChats = onChatChange(client, read);
    const poll = window.setInterval(read, MASTER_CHAT.refreshMs);
    return () => { alive = false; off(); offChats(); window.clearInterval(poll); };
  }, [client, enabled, sync]);
  return rows;
}

export const useMasterId = (projectId: string): string | null => useIdx((s) => masterIdOf(s.sessions, projectId));

/** What the chat in front is: a master chat (existing, or the draft that will become one) and the agent it runs on. */
export function useMasterHere(): { master: boolean; draft: boolean; kind: string | null; projectId: string | null; all: boolean } {
  const on = useMasterOn();
  const sessionId = useChatSessionId();
  const projectId = useIdx((s) => s.activeProjectId);
  const sessionRole = useIdx((s) => (sessionId ? s.sessions[sessionId]?.role : undefined));
  const sessionKind = useIdx((s) => (sessionId ? s.sessions[sessionId]?.kind : undefined));
  const sessionAll = useIdx((s) => (sessionId ? s.sessions[sessionId]?.masterScope === 'all' : false));
  const pending = useIdx((s) => s.masterPending !== null && s.masterPending.projectId === s.activeProjectId);
  const draftKind = useIdx((s) => s.profiles.find((p) => p.id === s.draft.profileId)?.provider);
  if (!on) return { master: false, draft: false, kind: null, projectId, all: false };
  if (sessionId) return { master: sessionRole === 'master', draft: false, kind: sessionKind ?? null, projectId, all: sessionRole === 'master' && sessionAll };
  return { master: pending, draft: pending, kind: pending ? draftKind ?? 'claude' : null, projectId, all: false };
}

/** The open and needs-you counts of a project, from the host, refreshed on `work.changed`. Null until read, and while the switch is Off. */
export function useWorkCounts(projectId: string | null, enabled = true, withChats = false): WorkCounts | null {
  const client = useClientOr();
  const [counts, setCounts] = useState<WorkCounts | null>(null);
  const sync = useResync('project-work-counts');
  useEffect(() => {
    if (!client || !enabled || !projectId) { setCounts(null); return undefined; }
    let alive = true;
    let seq = 0; // ticket 1611: only the newest answer counts (the 20 s read and the event read overlap; a slow old answer must not overwrite a newer one)
    const read = (): void => { const mine = ++seq; void client.call('work.counts', { projectId, ...(withChats ? { withChats: true } : {}) }).then((c) => { if (alive && mine === seq) setCounts(c); }, () => { if (alive && mine === seq) setCounts(null); }); };
    read();
    const off = client.on('work.changed', read);
    // Chats on no work item change without a work event: read again now and then (bounded, never per event).
    const offChats = withChats ? onChatChange(client, read) : null;
    const poll = withChats ? window.setInterval(read, MASTER_CHAT.refreshMs) : null;
    return () => { alive = false; off(); offChats?.(); if (poll !== null) window.clearInterval(poll); };
  }, [client, projectId, enabled, withChats, sync]);
  return counts;
}

/** The project's work rows (closed ones too; `MASTER_CHAT.appMaster.key` = every project), from the host, refreshed on `work.changed`. `null` = not read; `'failed'` = the host did not answer. */
export function useWorkRows(projectId: string | null, enabled = true, withChats = false): WorkRow[] | 'failed' | null {
  const client = useClientOr();
  const [rows, setRows] = useState<WorkRow[] | 'failed' | null>(null);
  const sync = useResync('work-rows');
  useEffect(() => {
    if (!client || !enabled || !projectId) { setRows(null); return undefined; }
    let alive = true;
    let seq = 0; // ticket 1611: only the newest answer counts (the 20 s read and the event read overlap; a slow old answer must not overwrite a newer one)
    const read = (): void => { const mine = ++seq; void client.call('work.list', { ...(projectId === MASTER_CHAT.appMaster.key ? { all: true as const } : { projectId }), includeDone: true, ...(withChats ? { withChats: true } : {}) }).then((r) => { if (alive && mine === seq) setRows(r); }, () => { if (alive && mine === seq) setRows('failed'); }); };
    read();
    const off = client.on('work.changed', read);
    const offChats = withChats ? onChatChange(client, read) : null;
    const poll = withChats ? window.setInterval(read, MASTER_CHAT.refreshMs) : null;
    return () => { alive = false; off(); offChats?.(); if (poll !== null) window.clearInterval(poll); };
  }, [client, projectId, enabled, withChats, sync]);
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

/**
 * ticket 1602: work items whose owner chat finished its turn today with nothing pending and nothing running ("Ready for review": it never closes the
 * item). The host's own `work.updates` answer of kind `review`, newest first; refreshed on `work.changed`. Empty while the switch is Off or the host
 * does not know the method.
 */
export function useReadyForReview(since: number, enabled = true): WorkUpdate[] {
  const client = useClientOr();
  const [rows, setRows] = useState<WorkUpdate[]>([]);
  const sync = useResync('work-reviews');
  useEffect(() => {
    if (!client || !enabled) { setRows([]); return undefined; }
    let alive = true;
    let seq = 0;
    const read = (): void => {
      const mine = ++seq;
      void client.call('work.updates', { since }).then((r) => {
        if (!alive || mine !== seq) return;
        const seen = new Set<string>();
        const out: WorkUpdate[] = [];
        for (const u of r.groups.flatMap((g) => g.updates).sort((a, b) => b.at - a.at)) {
          if (u.kind !== 'review' || seen.has(u.itemId)) continue;
          seen.add(u.itemId);
          out.push(u);
        }
        setRows(out);
      }, () => { if (alive) setRows([]); });
    };
    read();
    const off = client.on('work.changed', read);
    const poll = window.setInterval(read, MASTER_CHAT.refreshMs);
    return () => { alive = false; off(); window.clearInterval(poll); };
  }, [client, enabled, since, sync]);
  return rows;
}

/**
 * ticket 1591: the person's asks kept by a coordinator chat (`asks.list`), from the host, read again on `work.changed` (the host sends one when an ask changes) and now and then.
 * Null until read and while the switch is Off; `'failed'` when the host did not answer.
 */
export function useAsks(sessionId: string | null, enabled = true): AsksList | 'failed' | null {
  const client = useClientOr();
  const [list, setList] = useState<AsksList | 'failed' | null>(null);
  const sync = useResync('asks');
  useEffect(() => {
    if (!client || !enabled || !sessionId) { setList(null); return undefined; }
    let alive = true;
    const read = (): void => { void client.call('asks.list', { sessionId }).then((r) => { if (alive) setList(r); }, () => { if (alive) setList('failed'); }); };
    read();
    const off = client.on('work.changed', read);
    const poll = window.setInterval(read, MASTER_CHAT.refreshMs);
    return () => { alive = false; off(); window.clearInterval(poll); };
  }, [client, sessionId, enabled, sync]);
  return list;
}

/** ticket 1608: the decisions the coordinator noted for this chat's scope (and for all projects), with a way to read them again after a removal. */
export function useDecisions(sessionId: string | null, enabled = true): { project: DecisionRow[]; all: DecisionRow[]; projectName: string | null } | null {
  const client = useClientOr();
  const [list, setList] = useState<{ project: DecisionRow[]; all: DecisionRow[]; projectName: string | null } | null>(null);
  const sync = useResync('decisions');
  useEffect(() => {
    if (!client || !enabled || !sessionId) { setList(null); return undefined; }
    let alive = true;
    const read = (): void => { void client.call('decisions.list', { sessionId }).then((r) => { if (alive) setList(r); }, () => { if (alive) setList(null); }); };
    read();
    const off = client.on('work.changed', read);
    return () => { alive = false; off(); };
  }, [client, sessionId, enabled, sync]);
  return list;
}
