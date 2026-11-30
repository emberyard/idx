import { EMPTY_CHATS, RECAP } from '#config';
import type { ChatRecap } from '@idx/protocol/schemas';
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Session } from '../host/rpc';
import { isTryLane } from '../compare/tryHide';
import { cn } from '../lib/cn';
import { useNow } from '../lib/useNow';
import { useClient, useIdx } from '../store/context';
import { waitingChats } from '../store/needsYou';
import { archiveMany } from '../store/putAway';
import { activityAt, sessionLabel } from '../store/selectors';
import { Button, Tooltip } from '../ui';
import { LABEL_PAD } from './geometry';
import { useItemShown } from './layout';
import { workerTaskOf } from './nest';

/*
 * ticket 1496 (H3): chats with nothing in them ("Hi", "hi??", "New chat") pile up. The sidebar OFFERS to archive them (one quiet line at the end
 * of the list) and never acts alone: one click archives exactly the chats it names, the toast has Undo, nothing is deleted. Two steps, rules
 * only: a cheap filter on what the window holds, then the host's read-only `session.recap` (stored rows) confirms each one.
 */

export interface EmptyFacts {
  sessions: readonly Session[];
  /** Chats that wait on the person (approval, question, error). */
  blocked: ReadonlySet<string>;
  /** The chat in front in each project, and snoozed chats: never offered. */
  front: ReadonlySet<string>;
  snoozed: ReadonlySet<string>;
  listedProject(projectId: string): boolean;
  now: number;
}

/** Step 1, from the window's own data: quiet for a day, nothing running or waiting, not pinned, no files changed, a short first message (or none). Quiet the longest first, capped. */
export function emptyPrefilter(f: EmptyFacts): Session[] {
  const E = EMPTY_CHATS;
  return f.sessions.filter((x) => !x.archived && x.kind !== 'shell' && !x.pinned && !x.handoff
    && x.status !== 'working' && x.status !== 'needs_you' && !f.blocked.has(x.id) && !f.front.has(x.id) && !f.snoozed.has(x.id)
    && f.listedProject(x.projectId) && !isTryLane(x.id) && workerTaskOf(x.id) === undefined
    && (x.labels?.did?.files ?? 0) === 0 && f.now - activityAt(x) >= E.idleMs && (x.preview ?? '').trim().length <= E.askChars)
    .sort((a, b) => activityAt(a) - activityAt(b) || a.id.localeCompare(b.id))
    .slice(0, E.checkMax);
}

/** Step 2, from the host's recap of the chat's stored rows: at most `maxAsks` short messages from you, a short reply (or none), no file changed. */
export function isEmptyRecap(r: Pick<ChatRecap, 'firstAsks' | 'lastReply' | 'files'>): boolean {
  const E = EMPTY_CHATS;
  // The host reads at most `asksScanned` asks: a full page means more than we can judge, never empty.
  if (r.firstAsks.length >= RECAP.asksScanned) return false;
  return r.files.count === 0 && r.firstAsks.length <= E.maxAsks && r.firstAsks.every((a) => a.trim().length <= E.askChars)
    && (r.lastReply === null || r.lastReply.trim().length <= E.replyChars);
}

/** The chats to offer now. Each candidate is asked about once per activity time (a new message asks again); a failed ask is never "empty". */
export function useEmptyChats(on: boolean): Session[] {
  const client = useClient();
  const sessions = useIdx((s) => s.sessions);
  const pending = useIdx((s) => s.pendingArchive);
  const attention = useIdx((s) => s.attention);
  const permissions = useIdx((s) => s.permissions);
  const frontBy = useIdx((s) => s.activeSessionByProject);
  const snoozes = useIdx((s) => s.snoozes);
  const projects = useIdx((s) => s.projects);
  const now = useNow(EMPTY_CHATS.checkEveryMs);
  const candidates = useMemo(() => {
    if (!on) return [];
    const blocked = new Set(waitingChats({ sessions, attention, permissions, pendingArchive: pending }).map((w) => w.sessionId));
    const front = new Set(Object.values(frontBy).filter((v): v is string => typeof v === 'string'));
    return emptyPrefilter({
      sessions: Object.values(sessions).filter((x) => !pending[x.id]), blocked, front, snoozed: new Set(Object.keys(snoozes)),
      // Chats with no project (quick chats) count too: they are where most empty chats are.
      listedProject: (id) => { const p = projects[id]; return p !== undefined && !p.archived; }, now,
    });
  }, [on, sessions, pending, attention, permissions, frontBy, snoozes, projects, now]);
  const verdicts = useRef(new Map<string, { at: number; empty: boolean }>());
  const [rev, setRev] = useState(0);
  const key = candidates.map((x) => `${x.id}:${activityAt(x)}`).join('|');
  useEffect(() => {
    let alive = true;
    const todo = candidates.filter((x) => verdicts.current.get(x.id)?.at !== activityAt(x));
    if (todo.length === 0) return;
    void (async () => {
      for (const x of todo) {
        if (!alive) return;
        const at = activityAt(x);
        try { verdicts.current.set(x.id, { at, empty: isEmptyRecap(await client.call('session.recap', { id: x.id })) }); }
        catch { verdicts.current.set(x.id, { at, empty: false }); }
      }
      if (alive) setRev((n) => n + 1);
    })();
    return () => { alive = false; };
  }, [key, client]); // eslint-disable-line react-hooks/exhaustive-deps -- `key` is `candidates` by value
  return useMemo(() => candidates.filter((x) => { const v = verdicts.current.get(x.id); return v !== undefined && v.empty && v.at === activityAt(x); }), [candidates, rev]); // eslint-disable-line react-hooks/exhaustive-deps
}

/** The one quiet line: "6 chats with nothing in them · Archive". Settings ▸ Chat list ▸ Offer to archive empty chats turns it off. */
export function EmptyChatsOffer() {
  const on = useItemShown('emptyChats');
  const list = useEmptyChats(on);
  const client = useClient();
  if (!on || list.length === 0) return null;
  const C = EMPTY_CHATS.copy;
  const names = list.slice(0, EMPTY_CHATS.hintNames).map((x) => sessionLabel(x)).join(', ');
  const more = list.length > EMPTY_CHATS.hintNames ? `, ${C.more(list.length - EMPTY_CHATS.hintNames)}` : '';
  const hint = `${C.hint} ${names}${more}.`;
  return (
    <div data-testid="empty-chats-offer" data-count={list.length} className={cn('flex min-w-0 items-center gap-2 pt-1 pr-2 text-xs text-sidebar-subtle-foreground', LABEL_PAD)}>
      {/* The tip's own box is the flex item: it must shrink too, or the count line pushes Archive out of a narrow sidebar. */}
      <Tooltip label={hint} className="min-w-0 flex-1"><span data-testid="empty-chats-line" className="min-w-0 flex-1 truncate" aria-description={hint}>{C.line(list.length)}</span></Tooltip>
      <Button size="sm" variant="quiet" className="shrink-0" data-testid="empty-chats-archive" aria-label={C.actionLabel(list.length)}
        onClick={() => { const ids = list.map((x) => x.id); void archiveMany(client, ids, C.done(ids.length)); }}>{C.action}</Button>
    </div>
  );
}
