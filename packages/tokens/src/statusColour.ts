/**
 * Status and risk colour, one table for desktop, phone web and iOS.
 *
 * Red is only a destructive action, a failed result, or a chat that runs without asking.
 * Amber is only "needs you", and the medium risk word.
 * Every other mode, a stopped chat and a paused chat are ink.
 * Hold to allow is the strong neutral primary; the hold fill is the affordance.
 * Light and dark use these same roles. A card is a fill plus a hairline in both themes.
 * Risk is a word and an icon. Colour only changes intensity: low ink, medium amber text, high red text.
 *
 * A host error the person can retry (overloaded, rate limit, network) is `stopped` (ink ring).
 * A real failed result is `failed` (red cross). Callers pass that split via `statusIdForSession`.
 */

import type { ColorRole } from './tokens.ts';

export const STATUS_IDS = ['running', 'waiting', 'stopped', 'failed', 'done'] as const;
export type StatusId = (typeof STATUS_IDS)[number];

export type StatusRule = {
  label: string;
  icon: 'loader' | 'triangle' | 'ring' | 'x' | 'check';
  /** `neutral` is ink. `attn` is amber. `danger` is red. `ok` is done. */
  hue: 'neutral' | 'attn' | 'danger' | 'ok';
  fill: string;
  ink: string;
  /** Full utility classes. Surfaces paint these; they do not keep a second colour map. */
  className: string;
  inkClass: string;
};

export const STATUS_RULE = {
  running: { label: 'Working', icon: 'loader', hue: 'neutral', fill: 'overlay-hover', ink: 'foreground', className: 'bg-overlay-hover text-foreground', inkClass: 'text-foreground' },
  waiting: { label: 'Needs you', icon: 'triangle', hue: 'attn', fill: 'attn-surface', ink: 'attn-text', className: 'bg-attn-surface text-attn-text', inkClass: 'text-attn-text' },
  stopped: { label: 'Stopped', icon: 'ring', hue: 'neutral', fill: 'overlay-hover', ink: 'muted-foreground', className: 'bg-overlay-hover text-muted-foreground', inkClass: 'text-muted-foreground' },
  failed: { label: 'Failed', icon: 'x', hue: 'danger', fill: 'danger-surface', ink: 'danger-text', className: 'bg-danger-surface text-danger-text', inkClass: 'text-danger-text' },
  done: { label: 'Done', icon: 'check', hue: 'ok', fill: 'ok-surface', ink: 'ok-text', className: 'bg-ok-surface text-ok-text', inkClass: 'text-ok-text' },
} as const satisfies Record<StatusId, StatusRule>;

export const RISK_IDS = ['low', 'medium', 'high'] as const;
export type RiskId = (typeof RISK_IDS)[number];

export const RISK_RULE = {
  low: { label: 'Low', icon: 'shield', hue: 'neutral', ink: 'muted-foreground', className: 'text-muted-foreground' },
  medium: { label: 'Medium', icon: 'triangle', hue: 'attn', ink: 'attn-text', className: 'text-attn-text' },
  high: { label: 'High', icon: 'octagon', hue: 'danger', ink: 'danger-text', className: 'text-danger-text' },
} as const satisfies Record<RiskId, { label: string; icon: 'shield' | 'triangle' | 'octagon'; hue: 'neutral' | 'attn' | 'danger'; ink: string; className: string }>;

/** The only jobs red is allowed to do. */
export const RED_USES = ['destructive-action', 'failed-result', 'runs-without-asking'] as const;
/** The only jobs amber is allowed to do. */
export const AMBER_USES = ['waiting-on-you', 'medium-risk'] as const;

/** Hold to allow. Not a danger button. The fill is an overlay token, not a tinted primary. */
/** Ticket 2047: the button is ink, so the fill is the ink button's own pressed step (the accent step was a blue band, and in dark its words failed contrast). */
export const HOLD_ALLOW = { variant: 'primary', hue: 'neutral', fillClass: 'bg-primary-pressed' } as const;

/**
 * IDX-1259 (design v3, 21 Nov): an approval, question or form card is a raised card (popover fill, hairline) with a `risk-stripe` on its left edge
 * and the risk in words at its top, so it cannot be read as a chat message. The stripe takes the risk ink: Low is neutral ink (never green),
 * Medium and a question or form are `attn`, High is `danger`. The word and its icon always go with the colour.
 */
export const CARD_TREATMENT = { fill: 'popover', edge: 'hairline', rail: 'risk' } as const;
export const RISK_STRIPE = { low: 'muted-foreground', medium: 'attn', high: 'danger', ask: 'attn' } as const;

/**
 * Ticket 2026: ONE mark per chat state, on every surface of the Mac and the iPhone: the sidebar or list row, the header pill, the edge of a
 * card. `rail` paints the bar at the left edge (`null` = none on a Mac row; the iPhone draws `QUIET_RAIL` so the column still reads), `ink`
 * the word, `pill` the header pill. The words are `WORDS.state` in @idx/protocol. Shapes keep their meaning: triangle = needs you, loader =
 * working, dot = new reply, x = failed,
 * shield-alert = runs without asking.
 */
export const STATE_IDS = ['needs', 'failed', 'bypass', 'working', 'reply', 'quiet'] as const;
export type StateId = (typeof STATE_IDS)[number];
export const STATE_MARK = {
  needs: { icon: 'triangle', rail: 'attn', ink: 'attn-text', pill: { fill: 'attn-surface', border: 'attn-border' } },
  failed: { icon: 'x', rail: 'danger', ink: 'danger-text', pill: { fill: null, border: 'danger' } },
  bypass: { icon: 'shield-alert', rail: null, ink: 'danger-text', pill: { fill: null, border: 'danger' } },
  working: { icon: 'loader', rail: 'subtle-foreground', bar: 'muted-foreground', ink: 'muted-foreground', pill: { fill: null, border: 'border' } },
  reply: { icon: 'dot', rail: 'foreground', ink: 'foreground', pill: { fill: null, border: 'border' } },
  quiet: { icon: null, rail: null, ink: 'subtle-foreground', pill: null },
} as const satisfies Record<StateId, { icon: string | null; rail: ColorRole | null; /** The header's bar, where it is not the rail's colour. */ bar?: ColorRole; ink: ColorRole; pill: { fill: ColorRole | null; border: ColorRole } | null }>;
/** The rail of a quiet row on the iPhone, where every row has one. */
export const QUIET_RAIL = 'muted' as const satisfies ColorRole;

/**
 * Ticket 2026: the bar at the left edge of a card, by what the card is. A request keeps its risk stripe (`RISK_STRIPE`); a plan waits like a
 * question; what stopped or failed is red; what waits by itself (a limit, a Mac that is away) needs nothing from the person, so it is ink.
 */
export const CARD_RAIL = { ...RISK_STRIPE, plan: 'attn', unsent: 'attn', failed: 'danger', checks: 'danger', waits: 'subtle-foreground' } as const satisfies Record<string, ColorRole>;

/** Session status and the chip state, named as the five status rules. `error` is a real failure; a retryable host error uses `stopped` via `statusIdForSession`. */
export const STATUS_FROM_SESSION = {
  working: 'running',
  needs_you: 'waiting',
  error: 'failed',
  done: 'done',
  idle: 'stopped',
} as const satisfies Record<string, StatusId>;

/** `retryable` is true when the stored error is a host condition the person can try again (overloaded, rate limit, network). */
export function statusIdForSession(status: string, retryable = false): StatusId {
  if (status === 'error') return retryable ? 'stopped' : STATUS_FROM_SESSION.error;
  const mapped: StatusId | undefined = (STATUS_FROM_SESSION as Record<string, StatusId>)[status];
  return mapped ?? 'stopped';
}

export function statusUsesRed(id: StatusId): boolean {
  return STATUS_RULE[id].hue === 'danger';
}
