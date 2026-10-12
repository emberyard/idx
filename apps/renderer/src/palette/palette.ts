import { DAY_MS, RENDERER } from '#config';
import { fuzzyScore } from '../lib/fuzzy';

export interface PaletteItem {
  id: string;
  group: 'Projects' | 'Chats' | 'From terminal' | 'Commands' | 'Messages';
  label: string;
  hint?: string;
  keys?: string;
  recency: number;
  running: boolean;
  run: () => void;
}
const GROUP_ORDER = { Projects: 0, Chats: 1, 'From terminal': 2, Commands: 3, Messages: 4 } as const;
const recencyBoost = (recency: number, now: number) => (recency > 0 ? Math.max(0, RENDERER.paletteRecencyMaxBoost - (now - recency) / DAY_MS) : 0);

export function rankPalette(items: readonly PaletteItem[], query: string, now: number, limit: number): PaletteItem[] {
  if (!query.trim()) {
    return [...items]
      .sort((a, b) => GROUP_ORDER[a.group] - GROUP_ORDER[b.group] || Number(b.running) - Number(a.running) || b.recency - a.recency)
      .slice(0, limit);
  }
  return items
    .map((i) => ({ i, s: fuzzyScore(query, `${i.label} ${i.hint ?? ''}`) }))
    .filter((x): x is { i: PaletteItem; s: number } => x.s !== null)
    .map((x) => ({ i: x.i, s: x.s + (x.i.running ? 5 : 0) + recencyBoost(x.i.recency, now) }))
    .sort((a, b) => b.s - a.s)
    .slice(0, limit)
    .map((x) => x.i);
}
