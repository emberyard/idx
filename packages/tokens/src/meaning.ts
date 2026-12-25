import type { MeaningRole } from './tokens.ts';

/**
 * IDX-1170: the meaning map as data. ONE meaning per colour, ONE colour per meaning; colour never works alone (every meaning has a fixed
 * shape and a fixed word). `docs/design/design-language.md` §0 prints this table; `packages/tokens/test/meaning.test.ts` keeps the two, and the
 * token values, in step. Four status hues in total (`danger`, `attn`, `ok`, `focus`); everything else is ink.
 *
 * `tokens` are the roles that carry the hue: the fill/glyph first (`base`), then the text and tint variants. A meaning with no tokens is ink
 * (a shape and a word, no hue). `mayAppear` / `mustNeverAppear` are read by lanes M, S and Y when they move a component, and by the class guard.
 */
export type MeaningId = 'danger' | 'attn' | 'ok' | 'focus' | 'state' | 'working' | 'quiet' | 'note' | 'low-risk' | 'medium-risk' | 'high-risk' | 'mode' | 'meter' | 'brand' | 'cli-mark' | 'content';

export interface Meaning {
  id: MeaningId;
  /** What the person reads. */
  name: string;
  /** The hue-carrying roles, base first. Empty = ink (no hue). */
  tokens: readonly MeaningRole[];
  /** The glyphs that always go with this meaning (never colour alone). */
  shapes: readonly string[];
  /** The words that always go with it. */
  words: readonly string[];
  mayAppear: string;
  mustNeverAppear: string;
}

export const MEANINGS: readonly Meaning[] = [
  {
    id: 'danger', name: 'Stop: danger or failure',
    tokens: ['danger', 'danger-text', 'danger-surface', 'danger-solid', 'on-danger'],
    shapes: ['octagon', 'shield-alert', 'x', 'circle-alert'],
    words: ['High risk', 'Failed', 'Error'],
    mayAppear: 'card rail and border, toast, banner, destructive button, meter at 100%',
    mustNeverAppear: 'diff deletions outside a code well, brand marks, project colours, hover states, decoration',
  },
  {
    id: 'attn', name: 'Waits on you',
    tokens: ['attn', 'attn-text', 'attn-surface', 'attn-border', 'on-attn'],
    shapes: ['triangle', 'square', 'diamond', 'gauge'],
    words: ['Needs you', 'Question', 'Plan', 'Limit', 'Medium risk', 'Near limit'],
    mayAppear: 'sidebar glyph and word, header pill, Inbox column, card rail, waiting count badge, near-limit meter',
    mustNeverAppear: 'modes, warnings that need no action, errors, metered accounts, working, time charts, CSV values, Undo toasts',
  },
  {
    id: 'ok', name: 'Done or success',
    tokens: ['ok', 'ok-text', 'ok-surface'],
    shapes: ['check'],
    words: ['Done', 'Allowed', 'Saved'],
    mayAppear: 'done glyph, done pill, success toast',
    mustNeverAppear: 'meters (fine is ink), diff additions outside a code well, links',
  },
  {
    id: 'focus', name: 'You are here',
    /* IDX-1259: the accent IS this steel blue. `accent-*` paints only the primary action, the selected sidebar row and the active tab. */
    tokens: ['focus', 'focus-text', 'accent-solid', 'accent-on', 'accent-surface', 'accent-text', 'accent-strong'],
    shapes: ['ring', 'underline'],
    words: [],
    mayAppear: 'focus ring, text selection, keyboard-highlighted row edge, links on the phone, a checked tick, the primary action button, the selected sidebar row, the active tab',
    mustNeverAppear: 'any status, info, working, questions, meters',
  },
  {
    id: 'state', name: 'Hover, pressed, selected',
    tokens: ['overlay-hover', 'overlay-pressed', 'overlay-selected'],
    shapes: ['fill'],
    words: [],
    mayAppear: 'any row, tab, menu item or button, on any surface',
    mustNeverAppear: 'as a status',
  },
  {
    id: 'working', name: 'Working or running',
    tokens: [], shapes: ['loader'], words: ['Working'],
    mayAppear: 'sidebar, header pill, Inbox Working rows, meters at normal (ink)', mustNeverAppear: 'any hue',
  },
  {
    id: 'quiet', name: 'Idle, stopped, queued, new reply',
    tokens: [], shapes: ['dot', 'hollow ring', 'clock', 'ink dot'], words: [],
    mayAppear: 'lists (ink tiers)', mustNeverAppear: 'any hue',
  },
  {
    id: 'note', name: 'Info, or a warning that needs no action',
    tokens: [], shapes: ['info circle', 'triangle-alert outline'], words: ['Note', 'Warning'],
    mayAppear: 'inline notes, toasts, notices (ink + icon)', mustNeverAppear: 'amber, blue',
  },
  {
    id: 'low-risk', name: 'Low risk (waiting)',
    tokens: [], shapes: ['shield-check'], words: ['Low risk'],
    mayAppear: 'risk chip, ink on the amber card', mustNeverAppear: 'green, an amber chip',
  },
  {
    id: 'medium-risk', name: 'Medium risk (waiting)',
    tokens: [], shapes: ['shield-alert outline'], words: ['Medium risk'],
    mayAppear: 'risk chip on a waiting card, in `attn-text`', mustNeverAppear: 'after the answer (log rows are ink)',
  },
  {
    id: 'high-risk', name: 'High risk',
    tokens: [], shapes: ['filled octagon'], words: ['High risk'],
    mayAppear: 'chip, rail, 2 px border, Review and Hold, in `danger`', mustNeverAppear: 'anywhere but a High-risk request (a red word also names Run without asking)',
  },
  {
    id: 'mode', name: 'Permission mode scale',
    tokens: [], shapes: ['exposure bars', 'mode icon'], words: ['mode name'],
    mayAppear: 'ink for every step but Run without asking, which is `danger-text` on the box and the header pill', mustNeverAppear: 'amber, a filled red, a per-chat sidebar alarm',
  },
  {
    id: 'meter', name: 'Limits and meters',
    tokens: [], shapes: ['bar (fill = what is left)'], words: ['Running low', 'Limit reached'],
    mayAppear: 'ink above 20% left, `attn` at 20% left or less, `danger` with nothing left (empty track, red outline)', mustNeverAppear: 'green or teal for "fine"',
  },
  {
    id: 'brand', name: 'Brand accent',
    tokens: [], shapes: [], words: [], mayAppear: 'none (ink primary)', mustNeverAppear: 'a chromatic accent',
  },
  {
    id: 'cli-mark', name: 'CLI marks',
    tokens: [], shapes: ['mark'], words: ['CLI name'],
    mayAppear: 'vendor colour by default; monochrome when switched off', mustNeverAppear: 'inside an `attn` or `danger` surface; in light unless it reaches 3:1',
  },
  {
    id: 'content', name: 'Content palette (code well only)',
    tokens: [], shapes: ['+ / - sign'], words: [],
    mayAppear: 'diff add and delete, syntax, ANSI, project colours (opt-in), inside wells', mustNeverAppear: 'outside wells without a sign',
  },
];

/** The four hue-carrying status meanings, in the order of the table. */
export const STATUS_MEANINGS = ['danger', 'attn', 'ok', 'focus'] as const satisfies readonly MeaningId[];
export type StatusMeaning = (typeof STATUS_MEANINGS)[number];

/** The base (fill or glyph) role of each status meaning. */
export const STATUS_BASE = { danger: 'danger', attn: 'attn', ok: 'ok', focus: 'focus' } as const satisfies Record<StatusMeaning, MeaningRole>;

/** The meaning a role belongs to, or undefined. */
export const meaningOf = (role: string): MeaningId | undefined => MEANINGS.find((m) => (m.tokens as readonly string[]).includes(role))?.id;

/** Each status hue's centre (OKLCH degrees) and how far a variant (text, tint, solid) may drift from it. */
export const STATUS_HUE = { danger: 22, attn: 63, ok: 152, focus: 240 } as const satisfies Record<StatusMeaning, number>;
export const STATUS_HUE_TOLERANCE = 10;

/**
 * Minimum distances between meaning hues (the tests' thresholds, stated here so the doc can quote them): OKLab distance between any two
 * status colours, and between the focus blue and any status colour; and the lightness gap that lets two colours be told apart without
 * their shape (below it the pair must differ by shape and word, which every pair does).
 */
export const MEANING_DISTANCE = { status: 0.1, focus: 0.12, lightness: 0.05 } as const;
