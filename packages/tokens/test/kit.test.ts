import { describe, expect, it } from 'vitest';
import { contrast } from '../src/color.ts';
import { MIN, paint, type Layer } from '../src/contrast.ts';
import { KIT, KIT_NAMES, KIT_STATES, WIDGETS, expectedImpl, kitFor } from '../src/kit.ts';
import { MEANINGS } from '../src/meaning.ts';
import { COLOR_ROLES, type ColorRole, type ThemeName, motion, radius } from '../src/tokens.ts';

const THEMES: readonly ThemeName[] = ['light', 'dark'];
const isRole = (r: string): r is ColorRole => (COLOR_ROLES as readonly string[]).includes(r);
/** A state that is allowed to fall below the text minimum: a disabled control is exempt (WCAG 1.4.3), an unknown meter is a hint, not content. */
/** The page and card surfaces a component sits on: never a role the component itself paints. */
const SURFACES = new Set(['background', 'card']);
/** Marks whose fill is a graphic (a bar, a track, a thumb), judged at 3:1; the text beside a meter sits on the page. */
const GRAPHIC = new Set(['Meter', 'Switch']);
const EXEMPT = new Set(['disabled', 'unknown']);

describe('kit contract (IDX-1164 K0)', () => {
  it('names every component once and every surface has some', () => {
    expect(KIT_NAMES.length).toBe(43);
    for (const s of ['desktop', 'phone-web', 'native'] as const) expect(kitFor(s).length).toBeGreaterThan(10);
  });

  for (const name of KIT_NAMES) {
    const k = KIT[name];
    describe(name, () => {
      it('has variants, known states, a real radius and motion token, and sane targets', () => {
        expect(k.variants.length).toBeGreaterThan(0);
        expect(new Set(k.variants).size).toBe(k.variants.length);
        for (const s of k.states) expect(KIT_STATES).toContain(s);
        expect(Object.keys(radius)).toContain(k.radius);
        if (k.motion) expect(Object.keys(motion)).toContain(k.motion);
        expect(k.minTarget.phone).toBe(44);
        expect(k.surfaces.length).toBeGreaterThan(0);
        for (const [group, sizes] of Object.entries(k.sizes)) for (const [n, px] of Object.entries(sizes)) expect(px, `${group}.${n}`).toBeGreaterThan(0);
      });
      it('names only real colour roles, and only roles it lists as allowed', () => {
        for (const r of k.tokens) expect(isRole(r), `token ${r}`).toBe(true);
        for (const table of [k.roles, k.ink]) {
          for (const [variant, states] of Object.entries(table)) {
            expect(k.variants, `variant ${variant}`).toContain(variant);
            for (const [state, role] of Object.entries(states)) {
              expect(KIT_STATES, `state ${state}`).toContain(state);
              expect(isRole(role), `${variant}.${state} ${role}`).toBe(true);
              if (!SURFACES.has(role)) expect(k.tokens, `${variant}.${state} ${role} is not in tokens`).toContain(role);
            }
          }
        }
      });
      for (const theme of THEMES) {
        it(`text passes 4.5:1 on its fill in ${theme} (disabled exempt); the fill step shows against the page`, () => {
          for (const [variant, inks] of Object.entries(k.ink)) {
            for (const [state, inkRole] of Object.entries(inks)) {
              if (EXEMPT.has(state)) continue;
              const fills = k.roles[variant] ?? {};
              // The fill in force for this state: the state's own, else the nearest earlier one (a state with no fill keeps the rest fill).
              const fillRole = fills[state as keyof typeof fills] ?? fills.rest;
              for (const base of ['background', 'card'] as const) {
                const textOnPage = name === 'Meter';
                const bgLayers: Layer[] = fillRole && fillRole !== base && !textOnPage ? [base, fillRole] : [base];
                const bg = paint(theme, bgLayers);
                const fg = paint(theme, [...bgLayers, inkRole as ColorRole]);
                const min = GRAPHIC.has(name) && !textOnPage ? MIN.ui : MIN.text;
                expect(contrast(fg, bg), `${name}.${variant}.${state} ${inkRole} on ${fillRole ?? base} over ${base} (${theme})`).toBeGreaterThanOrEqual(min);
                if (textOnPage && fillRole && state !== 'unknown') expect(contrast(paint(theme, [base, fillRole]), bg), `${name}.${variant}.${state} mark ${fillRole} (${theme})`).toBeGreaterThanOrEqual(MIN.ui);
              }
            }
          }
        });
      }
    });
  }

  it('expectedImpl restricts to a surface and reads that surface\'s unit (px or pt)', () => {
    expect(expectedImpl('desktop').Button).toEqual({ variants: ['primary', 'secondary', 'ghost', 'quiet', 'danger'], sizes: { md: 32, sm: 28, xs: 28 } });
    expect(expectedImpl('native').Button?.sizes).toEqual({ regular: 44, big: 50 });
    expect(expectedImpl('desktop').Sheet).toBeUndefined();
    expect(expectedImpl('phone-web').Sheet).toBeDefined();
  });

  it('list status glyphs match the phone contract (IDX-1185 PH-64)', () => {
    expect(WIDGETS.statusGlyph.keys).toEqual(['waiting', 'failed', 'working', 'stopped']);
    expect(WIDGETS.statusGlyph.waiting).toMatchObject({ shape: 'triangle', lucide: 'triangle', sfSymbol: 'triangle.fill', motion: 'still', sizePt: 12 });
    expect(WIDGETS.statusGlyph.failed).toMatchObject({ shape: 'x', lucide: 'x', sfSymbol: 'xmark', motion: 'still' });
    expect(WIDGETS.statusGlyph.working).toMatchObject({ shape: 'ring', lucide: 'circle', sfSymbol: 'circle', motion: 'still' });
    expect(KIT.StatusGlyph.tokens).toEqual(expect.arrayContaining(['attn', 'danger', 'muted-foreground']));
  });

  it('button heights are the control tokens: 32, 28 and xs = 28 (IDX-1183)', () => {
    expect(KIT.Button.sizes.desktop).toEqual({ md: 32, sm: 28, xs: 28 });
    expect(KIT.IconButton.sizes.desktop).toEqual(KIT.Button.sizes.desktop);
  });

  it('IDX-1191: a toast rests on the card, a tooltip corner is md', () => {
    expect(KIT.Toast.roles).toEqual({ info: { rest: 'card' }, undo: { rest: 'card' }, error: { rest: 'card' } });
    expect(KIT.Toast.tokens).toEqual(expect.arrayContaining(['card', 'foreground', 'danger-text']));
    expect(KIT.Toast.tokens).not.toContain('popover');
    expect(KIT.Tooltip.radius).toBe('md');
  });

  describe('widgets obey the meaning map', () => {
    const meaning = (id: string) => MEANINGS.find((m) => m.id === id);
    it('risk chip: High is danger, Medium is attn, the rest are quiet ink; every tone has a fill and an ink role', () => {
      const w = WIDGETS.riskChip;
      expect(w.levels).toHaveLength(6);
      expect(w.tone.serious).toBe('danger');
      expect(w.tone.caution).toBe('attn');
      for (const l of ['safe', 'question', 'plan', 'unrated'] as const) expect(w.tone[l]).toBe('quiet');
      expect(meaning('danger')?.words).toContain('High risk');
      expect(meaning('attn')?.words).toContain('Medium risk');
      expect(meaning('quiet')?.tokens).toEqual([]);
      for (const t of Object.values(w.tone)) { expect(isRole(w.fill[t])).toBe(true); expect(isRole(w.ink[t])).toBe(true); }
      expect(w.fill.danger).toBe('danger-surface');
      expect(w.ink.danger).toBe('danger-text');
    });
    it('status chip: Needs you is attn, Failed is danger, Done is ok, Working has no hue', () => {
      const w = WIDGETS.statusChip;
      expect(w.tone).toMatchObject({ needs_you: 'attn', failed: 'danger', done: 'ok', running: 'neutral' });
      expect(meaning('working')?.tokens).toEqual([]);
      expect(meaning('attn')?.words).toContain('Needs you');
      expect(meaning('ok')?.words).toContain('Done');
      expect(meaning('danger')?.words).toContain('Failed');
      for (const t of Object.values(w.tone)) { expect(isRole(w.fill[t])).toBe(true); expect(isRole(w.ink[t])).toBe(true); }
    });
    it('chips paint text on their fill at 4.5:1 in both themes', () => {
      for (const theme of THEMES) for (const w of [WIDGETS.riskChip, WIDGETS.statusChip]) for (const t of Object.keys(w.fill) as Array<keyof typeof w.fill>) {
        const fill = (w.fill as Record<string, ColorRole>)[t]!; const ink = (w.ink as Record<string, ColorRole>)[t]!;
        const bg = paint(theme, ['background', fill]);
        expect(contrast(paint(theme, ['background', fill, ink]), bg), `${String(t)} ${theme}`).toBeGreaterThanOrEqual(MIN.text);
      }
    });
    it('approval slots keep Deny left of Allow, Later only in the Inbox; the meter thresholds are 80 and 100', () => {
      expect(WIDGETS.approvalCard.order).toEqual(['deny', 'allow']);
      expect(WIDGETS.approvalCard.laterOnlyIn).toBe('inbox');
      expect(WIDGETS.usageMeter).toMatchObject({ nearAt: 80, reachedAt: 100 });
      expect(WIDGETS.macCard.states).toEqual(['on', 'off', 'wait']);
    });
  });
});
