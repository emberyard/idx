/**
 * IDX-1218. Status and risk colour, one table for desktop, phone web and iOS.
 *
 * Red is only a destructive action or a failed result.
 * Amber is only "needs you", and the medium risk word.
 * A mode, a stopped chat and a paused chat are ink.
 * Hold to allow is the strong neutral primary; the hold fill is the affordance.
 * Light and dark use these same roles. A card is a fill plus a hairline in both themes.
 * Risk is a word and an icon. Colour only changes intensity: low ink, medium amber text, high red text.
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
};

export const STATUS_RULE = {
  running: { label: 'Running', icon: 'loader', hue: 'neutral', fill: 'overlay-hover', ink: 'foreground' },
  waiting: { label: 'Needs you', icon: 'triangle', hue: 'attn', fill: 'attn-surface', ink: 'attn-text' },
  stopped: { label: 'Stopped', icon: 'ring', hue: 'neutral', fill: 'overlay-hover', ink: 'muted-foreground' },
  failed: { label: 'Failed', icon: 'x', hue: 'danger', fill: 'danger-surface', ink: 'danger-text' },
  done: { label: 'Done', icon: 'check', hue: 'ok', fill: 'ok-surface', ink: 'ok-text' },
} as const satisfies Record<StatusId, StatusRule>;

export const RISK_IDS = ['low', 'medium', 'high'] as const;
export type RiskId = (typeof RISK_IDS)[number];

export const RISK_RULE = {
  low: { label: 'Low', icon: 'shield', hue: 'neutral', ink: 'muted-foreground' },
  medium: { label: 'Medium', icon: 'triangle', hue: 'attn', ink: 'attn-text' },
  high: { label: 'High', icon: 'octagon', hue: 'danger', ink: 'danger-text' },
} as const satisfies Record<RiskId, { label: string; icon: string; hue: 'neutral' | 'attn' | 'danger'; ink: string }>;

/** The only jobs red is allowed to do. */
export const RED_USES = ['destructive-action', 'failed-result'] as const;
/** The only jobs amber is allowed to do. */
export const AMBER_USES = ['waiting-on-you', 'medium-risk'] as const;

/** Hold to allow. Not a danger button. */
export const HOLD_ALLOW = { variant: 'primary', hue: 'neutral' } as const;

/** One card in both themes. Risk stays in the chip. */
export const CARD_TREATMENT = { fill: 'card', edge: 'hairline', rail: 'none' } as const;

/** Session status and the chip state, named as the five status rules. */
export const STATUS_FROM_SESSION = {
  working: 'running',
  needs_you: 'waiting',
  error: 'failed',
  done: 'done',
  idle: 'stopped',
} as const satisfies Record<string, StatusId>;

export function statusUsesRed(id: StatusId): boolean {
  return STATUS_RULE[id].hue === 'danger';
}
