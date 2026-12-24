import { ALL_CHATS } from '#config';
import type { AllChatItem } from './allChats';

/** The rows of the All chats list, pure (tested without React): one plain heading per day group, and its chats. */
export type ListLine =
  | { t: 'group'; id: string; title: string; count: number }
  | { t: 'chat'; id: string; c: AllChatItem };

export type ActivityGroup = (typeof ALL_CHATS.groups)[number];
const DAY_MS = 86_400_000;

/** ticket 1790: which group a chat's last activity falls in, by the local calendar day (Today, Yesterday, the last `weekDays` days, Older). Pure. */
export function groupOf(at: number, now: number): ActivityGroup {
  const d = new Date(now);
  const midnight = new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime();
  if (at >= midnight) return 'today';
  if (at >= midnight - DAY_MS) return 'yesterday';
  if (at >= midnight - (ALL_CHATS.weekDays - 1) * DAY_MS) return 'week';
  return 'older';
}

/** ticket 1790: the chats (already newest first) under one plain heading per group of last activity; a group with nothing in it has no heading. */
export function dayLines(list: readonly AllChatItem[], now: number): ListLine[] {
  const by = new Map<ActivityGroup | 'archived', AllChatItem[]>();
  for (const c of list) {
    const g = c.archived ? 'archived' : groupOf(c.lastAt, now); // ticket 1946: archived chats close the list, under one heading
    const got = by.get(g);
    if (got) got.push(c); else by.set(g, [c]);
  }
  const out: ListLine[] = [];
  for (const g of [...ALL_CHATS.groups, 'archived' as const]) {
    const chats = by.get(g);
    if (!chats) continue;
    out.push({ t: 'group', id: `group:${g}`, title: g === 'archived' ? ALL_CHATS.archivedGroup : ALL_CHATS.copy.groupTitles[g], count: chats.length });
    for (const c of chats) out.push({ t: 'chat', id: c.id, c });
  }
  return out;
}

/** The next row that is a chat, going `dir` from `from` (a group row is never the highlighted one). `from` itself when there is none. */
export function stepChat(lines: readonly ListLine[], from: number, dir: 1 | -1): number {
  for (let i = from + dir; i >= 0 && i < lines.length; i += dir) if (lines[i]!.t === 'chat') return i;
  return from;
}
export const firstChat = (lines: readonly ListLine[]): number => Math.max(0, lines.findIndex((l) => l.t === 'chat'));
