import { describe, expect, it } from 'vitest';
import { PHONE_LOOK, PHONE_ON_DANGER, phoneAttnBadge, phoneContrast } from '../src/phone.ts';
import { resolveToken } from '../src/contrast.ts';
import { contrast, parseColor } from '../src/color.ts';
import { toCss } from '../src/css.ts';
import { colors } from '../src/tokens.ts';

describe('IDX-922: the shared phone look', () => {
  it('every text the phone draws on a badge, chip or button reads at 4.5:1 or better, light and dark', () => {
    for (const t of ['light', 'dark'] as const) {
      for (const { id, ratio } of phoneContrast(t)) expect(ratio, `${t}: ${id}`).toBeGreaterThanOrEqual(4.5);
    }
  });

  it('names only real token roles', () => {
    const roles = new Set(Object.keys(colors.light));
    const names = [PHONE_LOOK.needsDot, ...[PHONE_LOOK.accent, PHONE_LOOK.needs, PHONE_LOOK.danger, PHONE_LOOK.quiet].flatMap((s) => [s.fill, s.text])];
    for (const n of names) expect(roles.has(n), n).toBe(true);
  });

  it('the pinned amber count badge reads at 4.5:1 or better in both themes', () => {
    const b = phoneAttnBadge();
    expect(contrast(parseColor(b.text), parseColor(b.fill))).toBeGreaterThanOrEqual(4.5);
    expect(toCss()).toContain(`--idx-phone-attn-fill: ${b.fill};`);
  });

  it('the text on the red Hold to allow button reads at 4.5:1 or better on both themes\' red', () => {
    const on = resolveToken(PHONE_ON_DANGER.theme, PHONE_ON_DANGER.role);
    for (const t of ['light', 'dark'] as const) expect(contrast(on, resolveToken(t, 'error')), t).toBeGreaterThanOrEqual(4.5);
  });

  it('never puts white text on an amber fill again (the 1.9:1 badge of 4 Nov)', () => {
    expect(PHONE_LOOK.needs.fill).not.toBe('attn-needs');
    expect(PHONE_LOOK.needs.text).not.toBe('primary-foreground');
  });
});
