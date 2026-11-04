import { describe, expect, it } from 'vitest';
import { PHONE_LOOK, phoneContrast } from '../src/phone.ts';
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

  it('never puts white text on an amber fill again (the 1.9:1 badge of 4 Nov)', () => {
    expect(PHONE_LOOK.needs.fill).not.toBe('attn-needs');
    expect(PHONE_LOOK.needs.text).not.toBe('primary-foreground');
  });
});
