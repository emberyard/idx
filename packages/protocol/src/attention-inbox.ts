/**
 * How the Needs you inbox is ordered and when a banner is allowed to show.
 * The needs-you count itself is not decided here.
 */
import { ATTENTION_INBOX, type InboxNotifyKind } from './config-attention-inbox.js';

export interface Stamp {
  id: string;
  projectId: string;
  at: number;
}

/**
 * Projects stand in the order of their newest item. Inside a project, newest first.
 * A tie falls back to the project id, then the item id, so the order does not flicker.
 */
export function orderByProjectNewest<T extends Stamp>(items: readonly T[]): T[] {
  const newest = new Map<string, number>();
  for (const item of items) {
    const at = newest.get(item.projectId);
    if (at === undefined || item.at > at) newest.set(item.projectId, item.at);
  }
  return [...items].sort((a, b) => {
    const pa = newest.get(a.projectId) ?? 0;
    const pb = newest.get(b.projectId) ?? 0;
    if (pa !== pb) return pb - pa;
    if (a.projectId !== b.projectId) return a.projectId < b.projectId ? -1 : 1;
    if (a.at !== b.at) return b.at - a.at;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

export function projectGroups<T extends Stamp>(items: readonly T[]): Array<{ projectId: string; items: T[] }> {
  const groups: Array<{ projectId: string; items: T[] }> = [];
  for (const item of orderByProjectNewest(items)) {
    const last = groups[groups.length - 1];
    if (last && last.projectId === item.projectId) last.items.push(item);
    else groups.push({ projectId: item.projectId, items: [item] });
  }
  return groups;
}

/**
 * Quiet hours are a local clock hour, 0–23. A missing side, or the same hour twice, means off.
 * A window that passes midnight (22 to 7) covers the late hours and the early ones.
 */
export function inQuietHours(start: number | null | undefined, end: number | null | undefined, hour: number): boolean {
  if (start == null || end == null) return false;
  if (!Number.isInteger(start) || !Number.isInteger(end) || start < 0 || start > 23 || end < 0 || end > 23) return false;
  if (start === end) return false;
  if (start < end) return hour >= start && hour < end;
  return hour >= start || hour < end;
}

export interface KindFlags {
  approval?: boolean;
  question?: boolean;
  failure?: boolean;
  limit?: boolean;
  worker?: boolean;
}

/** A missing flag means on. A finished long run follows the existing "when a chat finishes" switch. */
export function kindEnabled(kind: InboxNotifyKind, flags: KindFlags | undefined, finished: boolean): boolean {
  if (kind === 'longRun') return finished === true;
  const flag = flags?.[kind];
  return flag !== false;
}

export function attentionKindToInbox(kind: 'permission' | 'question' | 'error' | 'done'): InboxNotifyKind {
  if (kind === 'permission') return 'approval';
  if (kind === 'question') return 'question';
  if (kind === 'error') return 'failure';
  return 'longRun';
}

export function shouldNotify(o: {
  master: boolean;
  kind: InboxNotifyKind;
  flags?: KindFlags;
  finished: boolean;
  quietStart: number | null;
  quietEnd: number | null;
  hour: number;
}): boolean {
  if (!o.master) return false;
  if (!kindEnabled(o.kind, o.flags, o.finished)) return false;
  if (inQuietHours(o.quietStart, o.quietEnd, o.hour)) return false;
  return true;
}

/** The menu-bar title. Zero of both is the quiet line; a zero half is left out. */
export function menuBarTitle(working: number, needs: number): string {
  const parts: string[] = [];
  if (working > 0) parts.push(ATTENTION_INBOX.copy.menuWorking(working));
  if (needs > 0) parts.push(ATTENTION_INBOX.copy.menuNeeds(needs));
  return parts.length > 0 ? parts.join(' · ') : ATTENTION_INBOX.copy.allClear;
}
