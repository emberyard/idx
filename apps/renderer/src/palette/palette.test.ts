import { expect, it } from 'vitest';
import { type PaletteItem, rankPalette } from './palette';

const item = (o: Partial<PaletteItem>): PaletteItem => ({ id: o.label ?? 'x', group: 'Projects', label: 'x', recency: 0, running: false, run: () => {}, ...o });
const now = 10 * 86_400_000;

it('with no query: running projects first, then recency; commands last', () => {
  const r = rankPalette([
    item({ label: 'cmd', group: 'Commands' }),
    item({ label: 'old', recency: 1 }),
    item({ label: 'busy', running: true, recency: 0 }),
    item({ label: 'fresh', recency: now - 1000 }),
  ], '', now, 10);
  expect(r.map((i) => i.label)).toEqual(['busy', 'fresh', 'old', 'cmd']);
});
it('with a query: fuzzy filters, boosts running', () => {
  const r = rankPalette([item({ label: 'idx' }), item({ label: 'idx-site', running: true }), item({ label: 'blog' })], 'idx', now, 10);
  expect(r.map((i) => i.label)).toEqual(['idx-site', 'idx']);
});

it('ticket 76: with no query, group caps bound each group', () => {
  const mk = (group: 'Projects' | 'Chats' | 'Commands', i: number) => ({ id: `${group}${i}`, group, label: `${group} ${i}`, recency: i, running: false, run: () => {} });
  const items = [...Array.from({ length: 500 }, (_, i) => mk('Projects', i)), ...Array.from({ length: 300 }, (_, i) => mk('Chats', i)), ...Array.from({ length: 5 }, (_, i) => mk('Commands', i))];
  const out = rankPalette(items, '', Date.now(), 40, { Projects: 8, Chats: 12, Commands: 60 });
  expect(out.filter((i) => i.group === 'Projects')).toHaveLength(8);
  expect(out.filter((i) => i.group === 'Chats')).toHaveLength(12);
  expect(out.filter((i) => i.group === 'Commands')).toHaveLength(5);
  expect(rankPalette(items, 'Chats 29', Date.now(), 40).length).toBeLessThanOrEqual(40);
});
