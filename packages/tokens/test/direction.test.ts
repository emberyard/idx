import { describe, expect, it } from 'vitest';
import { KIT } from '../src/kit.ts';
import { ios, radius, shadow, text, titles, typeRoles } from '../src/tokens.ts';

/**
 * IDX-1183 art direction (DIRECTION.md section 4, G2): the token keys that keep the look from drifting. A key added back (a radius alias, an in-flow shadow,
 * a weight past 600) fails here, not in a screenshot review.
 */
describe('direction: token keys', () => {
  it('radii are sm 6, md 8, lg 12, dialog 14, sheet 14, xl 16 and full, nothing else (IDX-1259 r2 adds dialog; design v4 adds sheet)', () => {
    expect(Object.keys(radius)).toEqual(['sm', 'md', 'lg', 'dialog', 'sheet', 'xl', 'full']);
  });
  it('shadows are menu, dialog, composer and the two sheet lifts (design v4), in both themes; only the sheet lifts carry a faint rim, never a border-weight ring', () => {
    for (const t of ['light', 'dark'] as const) {
      expect(Object.keys(shadow[t])).toEqual(['menu', 'dialog', 'composer', 'sheet', 'sheet-focus']);
      for (const [k, v] of Object.entries(shadow[t])) {
        if (!k.startsWith('sheet')) expect(v, k).not.toMatch(/0 0 0 1px/);
        // A rim is at most 9% (the `border` token is 12%: a sheet edge is a lift, not a line).
        for (const m of v.matchAll(/0 0 0 1px rgb\([\d ]+\/ ([\d.]+)\)/g)) expect(Number(m[1]), k).toBeLessThanOrEqual(0.09);
      }
    }
  });
  it('desktop weights are 400, 500 and 600; phone weights too, except the large title (700)', () => {
    for (const r of Object.values(typeRoles)) expect(['400', '500', '600']).toContain(r.weight);
    for (const t of Object.values(titles)) expect(['400', '500', '600']).toContain(t.weight);
    expect(Object.keys(ios.weight)).toContain('semibold');
  });
  it('a card title is 17/600 (IDX-1259; was 14/500)', () => {
    expect(text[titles.card.text]).toEqual(['17px', '24px']);
    expect(titles.card.weight).toBe('600');
  });
  it('the kit has no coloured-rail card and no tinted primary badge', () => {
    expect(KIT.Card.variants).toEqual(['plain', 'raised']);
    expect(KIT.Badge.variants).toEqual(['neutral', 'ok', 'attn', 'danger']);
  });
});
