import { DAY_MS, LIST_CAPS, LISTS } from '#config';
import type { Message, Session } from '../host/rpc';
import { sessionLabel } from './selectors';

/**
 * ticket 76: telling chats apart. Most quick chats are titled "hi"; a list of fifty "hi" rows is useless. These helpers
 * give each chat that shares its title with another a short secondary line: its first prompt when that says something
 * the title does not, else a compact time ("Today 08:01", "Mon 14:20", "12 Oct").
 */

/** The fields a list row needs to be told apart. */
export interface ChatTitleRow {
  id: string;
  title: string;
  preview?: string | undefined;
  lastEventAt: number;
}

const collapse = (text: string): string => text.replace(/\s+/g, ' ').trim();
const cut = (text: string, max: number): string => (text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`);
const key = (text: string): string => collapse(text).toLowerCase().replace(/[\s.,;:!?…]+$/, '');

/**
 * A chat's preview: its first user message text, whitespace-collapsed and cut to LISTS.previewChars. The host's stored
 * `session.preview` wins; loaded `messages` are the fallback (a chat opened before the host recorded one).
 */
export function chatPreview(session: Pick<Session, 'preview'>, messages?: readonly Message[]): string {
  if (session.preview) return cut(collapse(session.preview), LISTS.previewChars);
  const first = messages?.find((m) => m.role === 'user' && m.parts.some((p) => p.type === 'text' && p.text.trim()));
  const text = first?.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])).join(' ') ?? '';
  return cut(collapse(text), LISTS.previewChars);
}

const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'] as const;
const pad = (n: number): string => String(n).padStart(2, '0');
const startOfDay = (ts: number): number => { const d = new Date(ts); d.setHours(0, 0, 0, 0); return d.getTime(); };

/** "Today 08:01", "Yesterday 22:10", "Mon 14:20" (this week), "12 Oct" (this year), "12 Oct 2025" (older). Local time. */
export function compactTime(ts: number, now: number): string {
  const d = new Date(ts);
  const hm = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const days = Math.round((startOfDay(now) - startOfDay(ts)) / DAY_MS);
  if (days <= 0) return `Today ${hm}`;
  if (days === 1) return `Yesterday ${hm}`;
  if (days < LIST_CAPS.weekdayWithinDays) return `${WEEKDAYS[d.getDay()]} ${hm}`;
  const dm = `${d.getDate()} ${MONTHS[d.getMonth()]}`;
  return d.getFullYear() === new Date(now).getFullYear() ? dm : `${dm} ${d.getFullYear()}`;
}

/** A preview worth showing under `title`: non-empty and not just the title again. */
function usefulPreview(row: ChatTitleRow): string {
  const preview = row.preview ? collapse(row.preview) : '';
  if (!preview || key(preview) === key(sessionLabel(row))) return '';
  return cut(preview, LIST_CAPS.secondaryPreviewChars);
}

/** One row's secondary line on its own: a short preview when it adds something, else the compact time. */
export function chatSecondary(row: ChatTitleRow, now: number): string {
  return usefulPreview(row) || compactTime(row.lastEventAt, now);
}

/**
 * The secondary line for every row whose on-screen title another row shares (by id). Rows with a unique title get
 * none. Inside a group of same-titled rows, a preview is used only when no other row in the group has the same one
 * (two "hi" chats whose first prompt was also "hi" fall back to their times).
 */
export function distinctChatLabel(rows: readonly ChatTitleRow[], now: number = Date.now()): Map<string, string> {
  const groups = new Map<string, ChatTitleRow[]>();
  for (const r of rows) {
    const k = key(sessionLabel(r));
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const out = new Map<string, string>();
  for (const group of groups.values()) {
    if (group.length < 2) continue;
    const previews = group.map(usefulPreview);
    const counts = new Map<string, number>();
    for (const p of previews) if (p) counts.set(key(p), (counts.get(key(p)) ?? 0) + 1);
    group.forEach((r, i) => {
      const p = previews[i] ?? '';
      out.set(r.id, p && counts.get(key(p)) === 1 ? p : compactTime(r.lastEventAt, now));
    });
  }
  return out;
}
