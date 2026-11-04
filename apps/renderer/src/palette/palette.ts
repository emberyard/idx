import { DAY_MS, RENDERER } from '#config';
import { FRECENCY } from '@idx/protocol/config-frecency';
import { fuzzyScore } from '../lib/fuzzy';

export interface PaletteItem {
  id: string;
  group: 'Projects' | 'Chats' | 'From terminal' | 'Commands' | 'Messages' | 'Past chats' | 'Archive';
  label: string;
  hint?: string;
  /** ticket 631: more text a query matches that is not shown (a project's full folder path). */
  match?: string;
  keys?: string;
  recency: number;
  running: boolean;
  run: () => void;
  /** ticket 76: ⌘↵ opens the result in a new window (projects and chats). */
  runNewWindow?: () => void;
  /** ticket 182: pinned rows come first in their group (the quick switcher). */
  pinned?: boolean;
  /** ticket 174: shown as a tag after the label (an archived item says so). */
  tag?: string;
  /** ticket 165: ⌥↵ brings the result here (a project open in another window MOVES into this one). */
  runBringHere?: () => void;
  /** ticket 217: ⇧↵ opens a chat of the project in front in a new column beside the one in focus. */
  runInColumn?: () => void;
  /** ticket 529: dimmed: it stays in the list, `hint` says why, and choosing it does nothing. */
  disabled?: boolean;
  /** ticket 700: [start, length] ranges of `label` shown as highlighted matches (a message hit's snippet). */
  marks?: ReadonlyArray<readonly [number, number]>;
  /** ticket 712: the chat a Chats row opens: its CLI mark follows the label (left out for the default CLI, like the sidebar). */
  sessionId?: string;
  /** ticket 539: the row's frecency score (Labs ▸ Frecency On); absent = no habit known, the usual order. */
  frecency?: number;
}
const GROUP_ORDER = { Projects: 0, Chats: 1, 'From terminal': 2, Commands: 3, Messages: 4, 'Past chats': 5, Archive: 6 } as const;
const recencyBoost = (recency: number, now: number) => (recency > 0 ? Math.max(0, RENDERER.paletteRecencyMaxBoost - (now - recency) / DAY_MS) : 0);

/** ticket 539: what a habit adds to a typed match (small and capped: a better match still wins). */
export const frecencyBoost = (score: number | undefined): number => (score && score > 0 ? Math.min(FRECENCY.rank.maxBoost, FRECENCY.rank.perDoubling * Math.log2(1 + score)) : 0);

/**
 * Ranks ⌘K rows. With no query, rows come group by group (running first, then newest); `groupCaps` (ticket 76) bounds
 * each group so hundreds of projects or chats cannot crowd out the rest, and `limit` is not applied (the caps are). With
 * a query everything is fuzzy-ranked and cut to `limit`.
 */
export function rankPalette(items: readonly PaletteItem[], query: string, now: number, limit: number, groupCaps?: Partial<Record<PaletteItem['group'], number>>): PaletteItem[] {
  if (!query.trim()) {
    const sorted = [...items]
      .sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || Number(b.pinned ?? false) - Number(a.pinned ?? false) || Number(b.running) - Number(a.running) || (b.frecency ?? 0) - (a.frecency ?? 0) || b.recency - a.recency);
    if (!groupCaps) return sorted.slice(0, limit);
    const seen = new Map<PaletteItem['group'], number>();
    return sorted.filter((i) => {
      const n = (seen.get(i.group) ?? 0) + 1;
      seen.set(i.group, n);
      return n <= (groupCaps[i.group] ?? limit);
    });
  }
  return items
    .map((i) => ({ i, s: fuzzyScore(query, `${i.label} ${i.hint ?? ''}${i.match ? ` ${i.match}` : ''}`) }))
    .filter((x): x is { i: PaletteItem; s: number } => x.s !== null)
    .map((x) => ({ i: x.i, s: x.s + (x.i.running ? 5 : 0) + (x.i.pinned ? 3 : 0) + recencyBoost(x.i.recency, now) + frecencyBoost(x.i.frecency) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.i);
}
