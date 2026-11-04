import { contrast } from './color.ts';
import { paint, type TokenRef } from './contrast.ts';
import type { ColorRole, ThemeName } from './tokens.ts';

/**
 * IDX-922: the phone look both phone apps share (the web app in apps/phone and the iPhone app in apps/mobile), as token roles, so a
 * colour decision is made once. Ink for actions (the Mac's own primary, not a second accent), amber only for Needs you, red only for
 * danger, grey for everything else. A badge is a tinted surface with the role's foreground text, never white on amber (that measured
 * 1.9:1 on 4 Nov). The web app reads these names as `var(--idx-<role>)`; the iPhone app resolves them with `resolveToken`.
 */
export interface PhoneSwatch { fill: ColorRole; text: ColorRole }

export const PHONE_LOOK = {
  /** Buttons that do the main thing (Send, Allow, Start), the selected chip, the unread dot. */
  accent: { fill: 'primary', text: 'primary-foreground' },
  /** Needs you: the dot and the word on the page, and the count badge (tinted surface + amber text). */
  needs: { fill: 'warning-surface', text: 'attn-needs-foreground' },
  needsDot: 'attn-needs',
  /** Danger: a high-risk approval, a failed chat, a destructive confirm button (tinted, red text: white on red reads 3.5:1 in dark). */
  danger: { fill: 'error-surface', text: 'error-foreground' },
  /** Quiet chips (a mode that differs, a file count). */
  quiet: { fill: 'muted', text: 'muted-foreground' },
} as const satisfies {
  accent: PhoneSwatch; needs: PhoneSwatch; needsDot: ColorRole; danger: PhoneSwatch; quiet: PhoneSwatch;
};

/** Text pairs the phone draws, as `[text, surface below]` painted over the page and a card. Each must read at 4.5:1 or better. */
export const PHONE_TEXT_PAIRS: ReadonlyArray<{ id: string; text: TokenRef; on: readonly TokenRef[] }> = [
  { id: 'accent button', text: PHONE_LOOK.accent.text, on: ['background', PHONE_LOOK.accent.fill] },
  { id: 'needs badge on page', text: PHONE_LOOK.needs.text, on: ['background', PHONE_LOOK.needs.fill] },
  { id: 'needs badge on card', text: PHONE_LOOK.needs.text, on: ['card', PHONE_LOOK.needs.fill] },
  { id: 'needs word on card', text: PHONE_LOOK.needs.text, on: ['card'] },
  { id: 'danger badge on card', text: PHONE_LOOK.danger.text, on: ['card', PHONE_LOOK.danger.fill] },
  { id: 'danger button on page', text: PHONE_LOOK.danger.text, on: ['background', PHONE_LOOK.danger.fill] },
  { id: 'quiet chip on card', text: PHONE_LOOK.quiet.text, on: ['card', PHONE_LOOK.quiet.fill] },
  { id: 'muted text on card', text: 'muted-foreground', on: ['card'] },
];

/** Measured contrast of each phone text pair in a theme (WCAG ratio, 8-bit paint). */
export function phoneContrast(t: ThemeName): Array<{ id: string; ratio: number }> {
  return PHONE_TEXT_PAIRS.map((p) => ({ id: p.id, ratio: contrast(paint(t, [p.text]), paint(t, p.on)) }));
}
