import { contrast, rgbaToHex } from './color.ts';
import { paint, resolveToken, type TokenRef } from './contrast.ts';
import type { ColorRole, ThemeName } from './tokens.ts';

/**
 * IDX-922: the phone look both phone apps share (the web app in apps/phone and the iPhone app in apps/mobile), as token roles, so a
 * colour decision is made once. Ink for actions (the Mac's own primary, not a second accent), amber (`attn`) only for Needs you, red (`danger`) for
 * stop-and-read (a mode that never asks, High risk, a failure), grey for everything else (IDX-1170 meaning map). A badge is a tinted surface with the role's foreground text, never white on amber (that measured
 * 1.9:1 on 4 Nov). The web app reads these names as `var(--idx-<role>)`; the iPhone app resolves them with `resolveToken`.
 */
export interface PhoneSwatch { fill: ColorRole; text: ColorRole }

export const PHONE_LOOK = {
  /** Buttons that do the main thing (Send, Allow, Start), the selected chip, the unread dot. */
  accent: { fill: 'primary', text: 'primary-foreground' },
  /** Needs you: the dot and the word on the page, and the count badge (tinted surface + amber text). */
  needs: { fill: 'attn-surface', text: 'attn-text' },
  needsDot: 'attn',
  /** Danger: a high-risk approval, a failed chat, a destructive confirm button (tinted, red text: white on red reads 3.5:1 in dark). */
  danger: { fill: 'danger-surface', text: 'danger-text' },
  /** Quiet chips (a mode that differs, a file count). */
  quiet: { fill: 'muted', text: 'muted-foreground' },
  /** Links only (the focus steel blue, underlined on screen); never a button. */
  link: 'focus-text',
  /** A card one step above `card` (the Mac card, a needs-you card). */
  raised: 'popover',
} as const satisfies {
  accent: PhoneSwatch; needs: PhoneSwatch; needsDot: ColorRole; danger: PhoneSwatch; quiet: PhoneSwatch; link: ColorRole; raised: ColorRole;
};

/**
 * The amber count badge (the Inbox tab's number): the dark theme's light amber with the dark theme's ink, in BOTH themes. Light's deeper
 * amber gave dark ink only 4.4:1, and white on amber was 1.9:1. Pinned to one theme on purpose; the iPhone app names these `attn-fill`
 * and `on-attn`, and the web app reads them as `--idx-phone-attn-fill` / `--idx-phone-on-attn`.
 */
export const PHONE_ATTN_BADGE = { fill: { theme: 'dark', role: 'attn' }, text: { theme: 'dark', role: 'primary-foreground' } } as const satisfies Record<'fill' | 'text', { theme: ThemeName; role: ColorRole }>;

/**
 * Ticket 2026: the iPhone's one grid, in points. The rail stands at `edge`, everything written starts at `text`, text inside a well at `well`.
 * `row` is the least height of a list row, `button` a card's button and `buttonTall` a sheet's, `target` the least size of anything pressed.
 */
export const PHONE_GRID = { edge: 16, text: 28, well: 40, rail: 4, row: 58, button: 44, buttonTall: 48, target: 44, card: 16, gap: 8, limitChip: { width: 28, height: 4 },
  /** The large title of a root page: its mark and its icons, and how far it grows with the iPhone's text size (44 over 28). */
  mark: 22, icon: 22, titleRow: 52, titleScale: 44 / 28 } as const;
/** The dock at the foot of Chats and Inbox: the other page, New chat, speak. A list runs under it, under a soft fade. */
export const PHONE_DOCK = {
  height: 56, radius: 28, side: 124, sideSmall: 112, fade: 24, top: 12, bottom: 8, badge: 24,
  /** At large text: taller, the two named buttons lose their icons, and the words grow to 28 over 17. */
  heightLarge: 72, padLarge: 18, maxScale: 28 / 17, minScale: 0.75,
  /** Screens this narrow have the smaller side button. */
  narrow: 375,
} as const;

/** Text on the solid red Hold to allow button: the light theme's near-white ink in both themes (dark ink on red read 3.4:1). */
export const PHONE_ON_DANGER = { theme: 'light', role: 'primary-foreground' } as const satisfies { theme: ThemeName; role: ColorRole };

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
  { id: 'link on page', text: PHONE_LOOK.link, on: ['background'] },
];

/** Measured contrast of each phone text pair in a theme (WCAG ratio, 8-bit paint). */
export function phoneContrast(t: ThemeName): Array<{ id: string; ratio: number }> {
  return PHONE_TEXT_PAIRS.map((p) => ({ id: p.id, ratio: contrast(paint(t, [p.text]), paint(t, p.on)) }));
}

/** The pinned badge colours, as hex (the same in both themes). */
export function phoneAttnBadge(): { fill: string; text: string } {
  return { fill: rgbaToHex(resolveToken(PHONE_ATTN_BADGE.fill.theme, PHONE_ATTN_BADGE.fill.role)), text: rgbaToHex(resolveToken(PHONE_ATTN_BADGE.text.theme, PHONE_ATTN_BADGE.text.role)) };
}

/** IDX-922: the phone look as CSS custom properties (theme-following aliases, plus the pinned badge). */
export function phoneCssVars(): Array<[string, string]> {
  const b = phoneAttnBadge();
  return [
    ['idx-phone-link', `var(--idx-${PHONE_LOOK.link})`], ['idx-phone-raised', `var(--idx-${PHONE_LOOK.raised})`],
    ['idx-phone-attn-fill', b.fill], ['idx-phone-on-attn', b.text], ['idx-phone-on-danger', rgbaToHex(resolveToken(PHONE_ON_DANGER.theme, PHONE_ON_DANGER.role))],
  ];
}
