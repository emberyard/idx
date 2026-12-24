import type { Session } from '../host/rpc';
import type { Message, Project, Window as IdxWindow } from '../host/rpc';
import type { SessionEvent } from '../host/rpc';
import type { IdxState } from './store';

/** A queued or paused row is listed whatever its age, so it never marks how far back the pages have read. */
export const waits = (m: Message): boolean => m.queued === true || m.paused !== undefined;
/** ticket 1917: where the page before these rows starts (the oldest stored one). */
export function cursorOf(rows: readonly Message[]): { ts: number; id: string } | undefined {
  const m = rows.find((x) => !waits(x));
  return m ? { ts: m.ts, id: m.id } : undefined;
}

/** Newest messages sit at the end; search from there (streaming updates hit the last one). */
function indexFromEnd(list: readonly Message[], id: string): number {
  for (let i = list.length - 1; i >= 0; i--) if (list[i]!.id === id) return i;
  return -1;
}

const withoutActivity = ({ activity: _step, ...rest }: Session): string => JSON.stringify(rest);
/** True when two copies of a chat differ at most in the step title. */
const sameButActivity = (a: Session, b: Session): boolean => a.activity !== b.activity && withoutActivity(a) === withoutActivity(b);

/**
 * ticket 63: a queued message (sent mid-turn, not yet delivered) arrives again without `queued` once Claude takes it:
 * it replaces the queued copy (never a duplicate) and moves to its delivered place in time order.
 */
export function upsertMessage(list: readonly Message[], msg: Message): Message[] {
  const i = indexFromEnd(list, msg.id);
  if (i !== -1 && list[i]!.queued && !msg.queued) return upsertMessage([...list.slice(0, i), ...list.slice(i + 1)], msg);
  if (i === -1) {
    const last = list.at(-1);
    // Appending in time order (the live case) needs no sort.
    if (!last || last.ts <= msg.ts) return [...list, msg];
    return [...list, msg].sort((a, b) => a.ts - b.ts);
  }
  const next = list.slice();
  next[i] = msg;
  return next;
}

type Delta = Extract<SessionEvent, { type: 'delta' }>;

/** ticket 839: the CLI said something again: its note about a quiet turn no longer holds. Nothing changes when there is no note. */
function dropNote(s: IdxState, sessionId: string, fromAgent: boolean): Partial<IdxState> {
  return fromAgent && s.activity[sessionId]?.kind === 'note' ? { activity: withoutKey(s.activity, sessionId) } : {};
}

function withoutKey<T>(rec: Record<string, T>, key: string): Record<string, T> {
  if (!(key in rec)) return rec;
  const next = { ...rec };
  delete next[key];
  return next;
}

/** Streaming append: extend the trailing text/thinking part of the message (or start one). */
export function applyDelta(list: readonly Message[], ev: Delta): Message[] {
  const existing = list[indexFromEnd(list, ev.messageId)];
  const base: Message = existing ?? { id: ev.messageId, sessionId: ev.sessionId, role: 'assistant', parts: [], ts: Date.now() };
  const parts = base.parts.slice();
  const last = parts.at(-1);
  if (last && last.type === ev.kind) parts[parts.length - 1] = { ...last, text: last.text + ev.text };
  else parts.push({ type: ev.kind, text: ev.text });
  return upsertMessage(list, { ...base, parts });
}

export function applySessionEvent(s: IdxState, ev: SessionEvent): Partial<IdxState> {
  switch (ev.type) {
    case 'message': {
      const list = s.messages[ev.sessionId] ?? [];
      // ticket 1917: an update to a row older than the pages read is not added (it would leave a hole above the page); its page brings it.
      const page = s.history[ev.sessionId];
      const m = ev.message;
      if (page?.hasMore && page.cursor && !waits(m) && m.ts < page.cursor.ts && indexFromEnd(list, m.id) === -1) return {};
      // ticket 199: a queued copy that is now delivered (same id, no `queued`) is the agent's acknowledgement: remember it as seen.
      const was = !ev.message.queued && ev.message.role === 'user' ? list[indexFromEnd(list, ev.message.id)] : undefined;
      const seen = was?.queued ? { seenMidTurn: { ...s.seenMidTurn, [ev.message.id]: true as const } } : {};
      return { messages: { ...s.messages, [ev.sessionId]: upsertMessage(list, ev.message) }, ...seen, ...dropNote(s, ev.sessionId, ev.message.role !== 'user') };
    }
    case 'delta':
      return { messages: { ...s.messages, [ev.sessionId]: applyDelta(s.messages[ev.sessionId] ?? [], ev) }, ...dropNote(s, ev.sessionId, true) };
    case 'permission': {
      const others = (s.permissions[ev.sessionId] ?? []).filter((p) => p.id !== ev.permission.id);
      return { permissions: { ...s.permissions, [ev.sessionId]: ev.permission.resolvedAs ? others : [...others, ev.permission] } };
    }
    case 'status': {
      const sess = s.sessions[ev.sessionId];
      // A chat that stopped working has nothing left to retry or compact.
      const activity = ev.status !== 'working' && s.activity[ev.sessionId] ? { activity: withoutKey(s.activity, ev.sessionId) } : {};
      const liveUsage = ev.status !== 'working' && s.liveUsage[ev.sessionId] ? { liveUsage: withoutKey(s.liveUsage, ev.sessionId) } : {};
      // The stop reason travels with the status (the composer shows it): keep it live, not only after a reload.
      const lastError = ev.status === 'error' ? (ev.error ?? sess?.lastError) : undefined;
      // A new turn makes the last turn's suggestions stale.
      const nextSteps = ev.status === 'working' && s.nextSteps[ev.sessionId] ? { nextSteps: withoutKey(s.nextSteps, ev.sessionId) } : {};
      return sess ? { sessions: { ...s.sessions, [ev.sessionId]: { ...sess, status: ev.status, lastError, lastStop: ev.status === 'error' ? ev.stop : undefined } }, ...activity, ...liveUsage, ...nextSteps } : { ...activity, ...liveUsage, ...nextSteps };
    }
    case 'activity':
      return { activity: ev.activity.kind === 'none' ? withoutKey(s.activity, ev.sessionId) : { ...s.activity, [ev.sessionId]: ev.activity } };
    case 'turn_usage':
      return { liveUsage: { ...s.liveUsage, [ev.sessionId]: ev.usage } };
    case 'next_steps':
      return { nextSteps: ev.suggestions.length === 0 ? withoutKey(s.nextSteps, ev.sessionId) : { ...s.nextSteps, [ev.sessionId]: ev.suggestions } };
    case 'session': {
      // ticket 1923: a new step title is for phones only; redrawing every list for it was the sidebar's load with many chats working.
      const was = s.sessions[ev.session.id];
      if (was && sameButActivity(was, ev.session)) return {};
      return { sessions: { ...s.sessions, [ev.session.id]: ev.session } };
    }
    case 'message_removed': {
      const list = s.messages[ev.sessionId];
      if (!list || !list.some((m) => m.id === ev.messageId)) return {};
      return { messages: { ...s.messages, [ev.sessionId]: list.filter((m) => m.id !== ev.messageId) } };
    }
    case 'phone':
      return { phone: { ...s.phone, [ev.sessionId]: ev.phone } };
    case 'live': {
      if ((s.live[ev.sessionId] === true) === ev.live) return {};
      return { live: ev.live ? { ...s.live, [ev.sessionId]: true as const } : withoutKey(s.live, ev.sessionId) };
    }
    default:
      return {};
  }
}

/** Applies a batch in order; one store update for the lot. */
export function applySessionEvents(s: IdxState, events: readonly SessionEvent[]): Partial<IdxState> {
  let next = s;
  for (const ev of events) next = { ...next, ...applySessionEvent(next, ev) };
  return next === s ? {} : { messages: next.messages, permissions: next.permissions, sessions: next.sessions, phone: next.phone, live: next.live, activity: next.activity, liveUsage: next.liveUsage, nextSteps: next.nextSteps, seenMidTurn: next.seenMidTurn };
}

export const applyProjectChanged = (s: IdxState, project: Project): Partial<IdxState> => ({
  projects: { ...s.projects, [project.id]: project },
});

/** The window's front project as the host/main sent it: null is Home, kept as-is; a stale id falls back. */
export function activeFrom(w: { projectIds: readonly string[]; activeProjectId: string | null }): string | null {
  if (w.activeProjectId === null) return null;
  return w.projectIds.includes(w.activeProjectId) ? w.activeProjectId : w.projectIds[0] ?? null;
}

export function applyWindowChanged(s: IdxState, w: IdxWindow): Partial<IdxState> {
  if (w.id !== s.windowId) return {};
  // ticket 86: a view window's record holds no projects by design (its view says what it shows). Main rewrites that record
  // whenever the pop-out is moved or resized; adopting it would clear the front project and show Home in the pop-out.
  if (s.windowKind === 'view' || w.kind === 'view') return {};
  return adoptWindowState(s, w);
}

/** Main pushed this window's projects (restore, a tab dragged in, "Move to window"). */
export function adoptWindowState(_s: Pick<IdxState, 'windowProjectIds' | 'projects'>, w: { projectIds: readonly string[]; activeProjectId: string | null; layout?: { dedicatedProjectId?: string; windowRole?: string } }): Partial<IdxState> {
  const activeProjectId = activeFrom(w);
  const role = w.layout?.windowRole;
  return {
    windowProjectIds: [...w.projectIds], activeProjectId,
    // ticket 76: main owns the window role (set when it made the window, cleared when a second project is dragged in).
    ...(w.layout ? { dedicatedProjectId: w.layout.dedicatedProjectId ?? null } : {}),
    ...(role === 'detached' || role === 'main' ? { windowRole: role } : {}),
  };
}
