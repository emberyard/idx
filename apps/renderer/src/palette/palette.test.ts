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
