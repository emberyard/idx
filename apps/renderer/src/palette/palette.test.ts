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

// ticket 539: Labs > Frecency. A row without a score ranks exactly as before.
it('frecency: with no query, a habit orders rows after running and before recency; no score changes nothing', () => {
  const rows = [item({ label: 'new', recency: now - 10 }), item({ label: 'habit', recency: 5, frecency: 6 }), item({ label: 'busy', running: true })];
  expect(rankPalette(rows, '', now, 10).map((i) => i.label)).toEqual(['busy', 'habit', 'new']);
  expect(rankPalette(rows.map(({ frecency: _f, ...r }) => r as PaletteItem), '', now, 10).map((i) => i.label)).toEqual(['busy', 'new', 'habit']);
});

it('frecency: with a query a habit lifts a match a little, but a clearly better match still wins', () => {
  const r = rankPalette([item({ label: 'a long scattered name with i d x apart', frecency: 40 }), item({ label: 'idx' })], 'idx', now, 10);
  expect(r[0]!.label).toBe('idx');
  const tie = rankPalette([item({ label: 'idx-a' }), item({ label: 'idx-b', frecency: 3 })], 'idx', now, 10);
  expect(tie[0]!.label).toBe('idx-b');
});
