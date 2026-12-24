import type { Session } from '@idx/protocol/schemas';
import { needsYou, type CoreState } from './state.ts';

/**
 * ticket 1904: finished results nobody has looked at, by the Mac's own rules (apps/renderer/src/work/review.ts), so both count the same. No stored state: a result
 * is the host's unread `done` item. Pure: no React, no platform.
 */
export interface HelperLink { sessionId: string; mainId: string }
export interface ReviewRow { session: Session; projectId: string; /** When it finished (the unread item's time). */ at: number }
export interface HeldResult { sessionId: string; at: number }

type Facts = Pick<CoreState, 'attention' | 'sessions' | 'projects' | 'snoozes'>;
const live = (x: Session | undefined): x is Session => x !== undefined && !x.archived && x.kind !== 'shell';

/** The lead a chat works for, or null when it is a chat of its own (pinned, or its lead is gone, in another project or a master chat). */
export function leadOf(x: Session, sessions: Readonly<Record<string, Session | undefined>>, links: readonly HelperLink[]): string | null {
  const id = links.find((l) => l.sessionId === x.id && l.mainId !== x.id)?.mainId;
  if (!id || x.pinned) return null;
  const lead = sessions[id];
  return live(lead) && lead.projectId === x.projectId && lead.role !== 'master' ? id : null;
}

/** The results to review, newest first. The one in front (`held`) stays in the list while it is in front. */
export function reviewRows(s: Facts, held: HeldResult | null = null, links: readonly HelperLink[] = []): ReviewRow[] {
  const at = new Map<string, number>();
  for (const a of s.attention) if (a.kind === 'done') at.set(a.sessionId, a.since);
  if (held && !at.has(held.sessionId)) at.set(held.sessionId, held.at);
  if (at.size === 0) return [];
  const waiting = new Set(needsYou(s).map((r) => r.session.id));
  const away = new Set(s.snoozes.map((z) => z.sessionId));
  const out: ReviewRow[] = [];
  for (const [id, since] of at) {
    const x = s.sessions[id];
    const p = x ? s.projects.find((y) => y.id === x.projectId) : undefined;
    if (!live(x) || p?.archived || x.status === 'working' || waiting.has(id) || away.has(id) || leadOf(x, s.sessions, links)) continue;
    out.push({ session: x, projectId: x.projectId, at: since });
  }
  return out.sort((a, b) => b.at - a.at || a.session.id.localeCompare(b.session.id));
}

/** The one Good, next opens: the row under the result in front, else the first of the rest; null when nothing else is left. */
export function nextReview(rows: readonly ReviewRow[], held: HeldResult | null): ReviewRow | null {
  const rest = rows.filter((r) => r.session.id !== held?.sessionId);
  if (rest.length === 0) return null;
  if (!held) return rest[0]!;
  return rest.find((r) => r.at < held.at || (r.at === held.at && r.session.id > held.sessionId)) ?? rest[0]!;
}

export interface WorkingChat { session: Session; projectId: string; /** Helpers running for it now. */ helpers: number }

/** What runs now, newest activity first. A helper is counted on its lead's row; the lead is listed while any helper runs. A chat that waits on him is not here. */
export function workingChats(s: Facts, links: readonly HelperLink[] = []): WorkingChat[] {
  const waiting = new Set(needsYou(s).map((r) => r.session.id));
  const out = new Map<string, WorkingChat>();
  for (const x of Object.values(s.sessions)) {
    if (!live(x) || x.status !== 'working') continue;
    const lead = leadOf(x, s.sessions, links);
    const row = lead ? s.sessions[lead]! : x;
    if (waiting.has(row.id) || s.projects.find((p) => p.id === row.projectId)?.archived) continue;
    const had = out.get(row.id);
    out.set(row.id, { session: row, projectId: row.projectId, helpers: (had?.helpers ?? 0) + (lead ? 1 : 0) });
  }
  return [...out.values()].sort((a, b) => b.session.lastEventAt - a.session.lastEventAt || a.session.id.localeCompare(b.session.id));
}
