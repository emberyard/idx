import { describe, expect, it } from 'vitest';
import { contrast, parseColor } from '../src/color.ts';
import { toCss } from '../src/css.ts';
import { radiusV2 } from '../src/look.ts';
import { colors, motion, radius, shadow, size } from '../src/tokens.ts';

/** IDX-1175 (polish lane P0, POLISH-SPEC R1 / R4 / R5 / R7 / R12): the scales the shared parts are built from. */
describe('radius scale (R4)', () => {
  it('is sm 6, md 8, lg 12, dialog 14, sheet 14, xl 16, full, and nothing else (IDX-1259 r2 adds dialog; design v4 adds sheet; IDX-1183: the aliases xs, control, 2xl, 3xl and code are gone)', () => {
    expect(radius).toEqual({ sm: '6px', md: '8px', lg: '12px', dialog: '14px', sheet: '14px', xl: '16px', full: '9999px' });
    expect(Object.keys(radius)).toEqual(['sm', 'md', 'lg', 'dialog', 'sheet', 'xl', 'full']);
  });
  it('has no radius of its own in the new look', () => {
    expect(radiusV2).toEqual({});
  });
  it('nests concentrically on the steps: a menu (lg 12) with 4 px padding holds md 8 rows; a dialog (xl 16) with 8 px padding holds md 8', () => {
    const px = (v: string) => Number.parseFloat(v);
    expect(px(radius.lg) - 4).toBe(px(radius.md));
    expect(px(radius.xl) - 8).toBe(px(radius.md));
  });
});

describe('size tokens behind the bar (R1 / R2 / R12)', () => {
  it('has one control height per size and inputs equal controls', () => {
    expect(size.control).toBe('32px');
    expect(size['control-sm']).toBe('28px');
    expect(size.input).toBe(size.control);
    expect(size['input-sm']).toBe(size['control-sm']);
  });
  it('has the tree indent, the small key hint, the focus ring and its 2 px offset, a one-line message box and a 12 px paragraph gap', () => {
    expect(size['tree-indent']).toBe('24px');
    expect(size['kbd-sm']).toBe('16px');
    expect(size['focus-ring']).toBe('2px');
    expect(size['focus-offset']).toBe('2px');
    expect(size['composer-min']).toBe('24px');
    expect(size['composer-slab']).toBe('72px');
    expect(size['prose-gap']).toBe('12px');
  });
  it('icons come in four sizes', () => {
    expect([size.icon, size['icon-sm'], size['icon-status'], size['icon-lg']]).toEqual(['16px', '14px', '12px', '20px']);
  });
});

describe('elevation (R5)', () => {
  it('a dark menu has a top highlight, a long soft shadow and a short contact shadow, and no ring (ticket 1183: the border token is the edge; design v4 adds the 1 px top highlight)', () => {
    expect(shadow.dark.menu.split('), ').length).toBe(2);
    expect(shadow.dark.menu).toMatch(/^0 1px 0 rgb\(255 255 255 \/ 0.06\) inset/);
    expect(shadow.dark.menu).not.toContain('0 0 0 1px');
    expect(shadow.dark.menu).toContain('0 20px 48px -10px');
  });
  it('floating shadows exist in both themes, and the stylesheet no longer erases them in dark', () => {
    for (const t of ['light', 'dark'] as const) {
      expect(shadow[t].menu.length).toBeGreaterThan(10);
      expect(shadow[t].dialog.length).toBeGreaterThan(10);
    }
    expect(toCss()).toContain('--shadow-menu: var(--idx-shadow-menu)');
  });
});

describe('states (R7)', () => {
  it('pressed primary is one step past hover, and its text stays readable', () => {
    for (const t of ['light', 'dark'] as const) {
      const ink = parseColor(colors[t]['primary-foreground']);
      const c = (role: 'primary' | 'primary-hover' | 'primary-pressed') => contrast(ink, parseColor(colors[t][role]));
      expect(colors[t]['primary-pressed']).not.toBe(colors[t]['primary-hover']);
      expect(c('primary-pressed')).toBeGreaterThanOrEqual(4.5);
      // the ink-on-fill contrast falls from rest to hover to pressed in this order: each step is a visible change
      expect(c('primary')).toBeGreaterThan(c('primary-hover'));
      expect(c('primary-hover')).toBeGreaterThan(c('primary-pressed'));
    }
  });
  it('the disabled content opacity is 60% (design v4)', () => {
    expect(toCss()).toContain('--idx-effect-disabled-opacity: 0.60');
  });
});

describe('motion (R8)', () => {
  it('has fast 120, base 160 and slow 220 (design v3 §1.9)', () => {
    expect([motion.fast, motion.base, motion.slow]).toEqual(['120ms', '160ms', '220ms']);
  });
});
