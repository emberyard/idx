/**
 * Status and risk colour, one table for desktop, phone web and iOS.
 *
 * Red is only a destructive action or a failed result.
 * Amber is only "needs you", and the medium risk word.
 * A mode, a stopped chat and a paused chat are ink.
 * Hold to allow is the strong neutral primary; the hold fill is the affordance.
 * Light and dark use these same roles. A card is a fill plus a hairline in both themes.
 * Risk is a word and an icon. Colour only changes intensity: low ink, medium amber text, high red text.
 *
 * A host error the person can retry (overloaded, rate limit, network) is `stopped` (ink ring).
 * A real failed result is `failed` (red cross). Callers pass that split via `statusIdForSession`.
 */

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
export const RED_USES = ['destructive-action', 'failed-result'] as const;
/** The only jobs amber is allowed to do. */
export const AMBER_USES = ['waiting-on-you', 'medium-risk'] as const;

/** Hold to allow. Not a danger button. The fill is an overlay token, not a tinted primary. */
/** IDX-1259 r2: the hold fill is the darker accent step, clearly visible on the steel-blue button (white 9% was not). */
export const HOLD_ALLOW = { variant: 'primary', hue: 'neutral', fillClass: 'bg-accent-strong' } as const;

/**
 * IDX-1259 (design v3, 21 Nov): an approval, question or form card is a raised card (popover fill, hairline) with a `risk-stripe` on its left edge
 * and the risk in words at its top, so it cannot be read as a chat message. The stripe takes the risk ink: Low is neutral ink (never green),
 * Medium and a question or form are `attn`, High is `danger`. The word and its icon always go with the colour.
 */
export const CARD_TREATMENT = { fill: 'popover', edge: 'hairline', rail: 'risk' } as const;
export const RISK_STRIPE = { low: 'muted-foreground', medium: 'attn', high: 'danger', ask: 'attn' } as const;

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
