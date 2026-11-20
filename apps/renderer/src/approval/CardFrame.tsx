import { APPROVAL_FLOW, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { RISK_RULE } from '@idx/tokens';
import { OctagonAlert, Shield, TriangleAlert, type LucideIcon } from 'lucide-react';
import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { guardKeyboard } from '../chat/cardFocus';
import { HoldAllow } from '../chat/HoldAllow';
import { cn } from '../lib/cn';
import { Button, Card, Tooltip } from '../ui';
import { type RiskTier } from './riskWord';

/**
 * ticket 1166 (wave 5): the approval card's frame, taken out of `ApprovalCard` so the ship confirms (commit on a protected branch, push, open a
 * pull request, re-run checks, send a fix again) are drawn by the same component: the rail, the head with the risk chip, the headline, the
 * consequence, the body and the answer row with its fixed slots (Deny / Not now on the left, Allow / Review / Hold rightmost).
 * `ApprovalCard` renders its own section through `CardFrame` and its chip through `RiskChipView`; nothing about how it looks or behaves changed.
 */

/** Icon named by the risk table (low shield, medium triangle, high octagon). */
const RISK_ICON: Record<(typeof RISK_RULE)[RiskTier]['icon'], LucideIcon> = { shield: Shield, triangle: TriangleAlert, octagon: OctagonAlert };

/** The risk chip: shape (icon) plus word, never colour alone. Colour is the risk table. */
export function RiskChipView({ tier, hint }: { tier: RiskTier; hint?: string | undefined }) {
  const rule = RISK_RULE[tier];
  const Icon = RISK_ICON[rule.icon];
  const chip = (
    <span data-testid="approval-risk" data-risk-chip={tier} data-risk-icon={rule.icon} {...(hint ? { 'aria-description': hint } : {})}
      className={cn('inline-flex h-badge shrink-0 items-center gap-1 rounded-sm bg-overlay-hover px-1.5 type-caption font-medium tabular-nums', rule.className)}>
      <Icon aria-hidden className="size-icon-sm" />{APPROVAL_FLOW.copy.risk[tier]}
    </span>
  );
  return hint ? <Tooltip label={hint}>{chip}</Tooltip> : chip;
}

export interface CardFrameProps extends Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'> {
  tier: RiskTier;
  /** `full` is the card in the chat; `row` the Inbox's. */
  variant?: 'full' | 'row';
  /** The card rises in once (a request that arrived live). */
  enter?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * ticket 1259 (design v3): the card is raised (popover fill, hairline) with a risk stripe on its left edge (`request-card`, colour from the risk table),
 * so it cannot be mistaken for a chat message. The risk is said in words at the top (`RiskLabel`). `data-accent` stays for tests and scripts.
 */
export const CardFrame = forwardRef<HTMLElement, CardFrameProps>(function CardFrame({ tier, variant = 'full', enter = false, className, children, ...rest }, ref) {
  return (
    <Card ref={ref as never} variant="raised" shape="transcript" role="group" tabIndex={-1} data-variant={variant} data-risk={tier} data-stripe={tier} data-accent={tier === 'high' ? 'danger' : 'needs'} {...rest}
      className={cn('group/perm request-card relative pl-5 outline-none focus-ring', enter && 'animate-message-in', className)}>
      {children}
    </Card>
  );
});

/** The risk in words at the top of a full card: the risk icon and "High risk" in the risk ink, on no chip. Never colour alone. */
export function RiskLabel({ tier, hint }: { tier: RiskTier; hint?: string | undefined }) {
  const rule = RISK_RULE[tier];
  const Icon = RISK_ICON[rule.icon];
  const label = (
    <span data-testid="approval-risk" data-risk-chip={tier} data-risk-icon={rule.icon} data-risk-label {...(hint ? { 'aria-description': hint } : {})}
      className={cn('inline-flex items-center gap-1.5 group-label', rule.className)}>
      <Icon aria-hidden className="size-icon-sm shrink-0" />{APPROVAL_FLOW.copy.risk[tier]}
    </span>
  );
  return hint ? <Tooltip label={hint}>{label}</Tooltip> : label;
}

/** Head of a full card: the risk in words on its own line, then the title (17/24 semibold) that says what is asked. */
export function FrameHead({ tier, title, hint, aside }: { tier: RiskTier; title: ReactNode; hint?: string | undefined; /** Quiet text at the right of the risk line (the chat or the age). */ aside?: ReactNode }) {
  return (
    <header className="flex min-w-0 flex-col gap-1">
      <div className="flex min-w-0 items-center justify-between gap-3">
        <RiskLabel tier={tier} hint={hint} />
        {aside ? <span className="min-w-0 truncate type-meta text-muted-foreground">{aside}</span> : null}
      </div>
      <h3 data-headline className="section-title min-w-0">{title}</h3>
    </header>
  );
}

/** The two answer slots keep one width in every state, so the answer never moves under the pointer. */
export const SLOT = 'min-w-24';

/**
 * The answer row of a confirm: `[Not now]` left, then ONE rightmost slot that is Allow (Low, Medium) or Review, then Hold to allow (High).
 * Same fixed slots, same ids, same hold button as the approval card.
 */
export function AnswerRow({ tier, state, allowLabel, notNowLabel = APPROVAL_FLOW.copy.notNow, armed, disabled, allowDisabled, onAllow, onNotNow, onHoldDone }: {
  tier: RiskTier;
  state: 'idle' | 'confirm' | 'review';
  allowLabel: string;
  notNowLabel?: string;
  armed: () => boolean;
  disabled?: boolean;
  allowDisabled?: boolean;
  onAllow: (how: 'pointer' | 'key') => void;
  onNotNow: () => void;
  onHoldDone: () => void;
}) {
  const click = (e: { detail: number }) => guardKeyboard(armed, () => onAllow(e.detail === 0 ? 'key' : 'pointer'))(e);
  return (
    <div data-permission-actions data-testid="approval-actions" className="mt-3 flex w-full min-w-0 items-center justify-end gap-2">
      <Button size="sm" variant="secondary" data-testid="approval-not-now" className={SLOT} disabled={disabled} onClick={onNotNow}>{notNowLabel}</Button>
      {state === 'review' ? (
        <HoldAllow armed={armed} disabled={disabled ?? false} className={SLOT} onDone={onHoldDone} />
      ) : tier === 'high' && state === 'idle' ? (
        <Button size="sm" variant="primary" data-testid="approval-review" data-review disabled={disabled || allowDisabled} className={SLOT} onClick={click}>
          {SERIOUS_APPROVAL.copy.review}</Button>
      ) : (
        <Button size="sm" data-testid="approval-allow" className={SLOT} disabled={disabled || allowDisabled} onClick={click}>{allowLabel}</Button>
      )}
    </div>
  );
}
