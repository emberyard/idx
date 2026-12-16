import { ALL_CHATS, MASTER_CHAT, type WorkPriority } from '#config';
import type { WorkRow } from '@idx/protocol/schemas';
import type { AllChatItem } from './allChats';

/**
 * ticket 1587 (slice 3): the Work view of the All chats page, pure (tested without React). The host's work list says which chat belongs to which piece of
 * work; this file only lays the page's rows out under it. State, priority and ticket are never worked out here: they are the host's words.
 */
export type { WorkRow };
export type WorkLine =
  | { t: 'group'; id: string; title: string; count: number }
  | { t: 'chat'; id: string; c: AllChatItem };

/** The item each chat is linked to (an item it owns wins over one it only helps with). A chat in none has no entry. */
export function linkIndex(rows: readonly WorkRow[]): Map<string, WorkRow> {
  const out = new Map<string, WorkRow>();
  const owns = new Set<string>();
  for (const r of rows) {
    for (const ref of r.chats) {
      if (ref.missing) continue;
      const mine = ref.role === 'owner';
      if (!out.has(ref.sessionId) || (mine && !owns.has(ref.sessionId))) { out.set(ref.sessionId, r); if (mine) owns.add(ref.sessionId); }
    }
  }
  return out;
}

export const chatLines = (list: readonly AllChatItem[]): WorkLine[] => list.map((c) => ({ t: 'chat', id: c.id, c }));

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
export function dayLines(list: readonly AllChatItem[], now: number): WorkLine[] {
  const by = new Map<ActivityGroup, AllChatItem[]>();
  for (const c of list) {
    const g = groupOf(c.lastAt, now);
    const got = by.get(g);
    if (got) got.push(c); else by.set(g, [c]);
  }
  const out: WorkLine[] = [];
  for (const g of ALL_CHATS.groups) {
    const chats = by.get(g);
    if (!chats) continue;
    out.push({ t: 'group', id: `group:${g}`, title: ALL_CHATS.copy.groupTitles[g], count: chats.length });
    for (const c of chats) out.push({ t: 'chat', id: c.id, c });
  }
  return out;
}

/**
 * The chats under their threads of work: one plain group row per item (title and how many of the shown chats it holds), in the host's order (what
 * needs the person first), then a last group for the chats on no list (outside chats too). A group with nothing to show is left out. Not a fold.
 */
export function workLines(list: readonly AllChatItem[], rows: readonly WorkRow[], index: ReadonlyMap<string, WorkRow>): WorkLine[] {
  const by = new Map<string, AllChatItem[]>();
  const none: AllChatItem[] = [];
  for (const c of list) {
    const item = c.kind === 'app' ? index.get(c.id) : undefined;
    if (!item) { none.push(c); continue; }
    const g = by.get(item.id);
    if (g) g.push(c); else by.set(item.id, [c]);
  }
  const out: WorkLine[] = [];
  const add = (id: string, title: string, chats: AllChatItem[]): void => {
    out.push({ t: 'group', id: `group:${id}`, title, count: chats.length });
    for (const c of chats) out.push({ t: 'chat', id: c.id, c });
  };
  for (const r of rows) { const g = by.get(r.id); if (g) add(r.id, r.title, g); }
  if (none.length > 0) add('none', MASTER_CHAT.workView.copy.noItemGroup, none);
  return out;
}

/** The next row that is a chat, going `dir` from `from` (a group row is never the highlighted one). `from` itself when there is none. */
export function stepChat(lines: readonly WorkLine[], from: number, dir: 1 | -1): number {
  for (let i = from + dir; i >= 0 && i < lines.length; i += dir) if (lines[i]!.t === 'chat') return i;
  return from;
}
export const firstChat = (lines: readonly WorkLine[]): number => Math.max(0, lines.findIndex((l) => l.t === 'chat'));

export const PRIORITY_ORDER: readonly WorkPriority[] = MASTER_CHAT.priorityOrder;
