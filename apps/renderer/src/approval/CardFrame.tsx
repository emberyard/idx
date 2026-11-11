import { APPROVAL_FLOW, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { guardKeyboard } from '../chat/cardFocus';
import { HoldAllow } from '../chat/HoldAllow';
import { riskIcon } from '../chat/risk';
import { cn } from '../lib/cn';
import { Button } from '../ui';
import { type RiskTier, tierLevel } from './riskWord';

/**
 * ticket 1166 (wave 5): the approval card's frame, taken out of `ApprovalCard` so the ship confirms (commit on a protected branch, push, open a
 * pull request, re-run checks, send a fix again) are drawn by the same component: the rail, the head with the risk chip, the headline, the
 * consequence, the body and the answer row with its fixed slots (Deny / Not now on the left, Allow / Review / Hold rightmost).
 * `ApprovalCard` renders its own section through `CardFrame` and its chip through `RiskChipView`; nothing about how it looks or behaves changed.
 */

const CHIP: Record<RiskTier, string> = {
  low: 'bg-muted text-muted-foreground',
  medium: 'bg-attn/15 text-attn-text',
  high: 'bg-error-surface text-error-foreground',
};

/** The risk chip: shape (icon) plus word, never colour alone. */
export function RiskChipView({ tier, hint }: { tier: RiskTier; hint?: string | undefined }) {
  const Icon = riskIcon(tierLevel(tier));
  return (
    <span data-testid="approval-risk" data-risk-chip={tier} {...(hint ? { title: hint } : {})}
      className={cn('inline-flex h-badge shrink-0 items-center gap-1 rounded-xs px-1.5 type-caption font-medium tabular-nums', CHIP[tier])}>
      <Icon aria-hidden className="size-icon-sm" />{APPROVAL_FLOW.copy.risk[tier]}
    </span>
  );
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

/** The section and its accent rail (red only for High risk; an inset shadow of the card's own shape, never a strip clipped by it). */
export const CardFrame = forwardRef<HTMLElement, CardFrameProps>(function CardFrame({ tier, variant = 'full', enter = false, className, children, ...rest }, ref) {
  const high = tier === 'high';
  return (
    <section ref={ref} role="group" tabIndex={-1} data-variant={variant} data-risk={tier} data-accent={high ? 'danger' : 'needs'} {...rest}
      className={cn('group/perm relative border-border bg-card outline-none focus-ring', variant === 'full' ? 'transcript-card p-4 pl-5' : 'rounded-lg border p-4 pl-5', enter && 'animate-message-in', className)}>
      <span aria-hidden data-accent-rail={high ? 'danger' : 'needs'} className={cn('accent-rail pointer-events-none absolute inset-0 rounded-[inherit]', high ? 'text-danger' : 'text-attn')} />
      {children}
    </section>
  );
});

/** Head of the full card: the state word on the left, the risk chip on the right. */
export function FrameHead({ tier, stateWord = APPROVAL_FLOW.copy.stateWord, hint }: { tier: RiskTier; stateWord?: string; hint?: string | undefined }) {
  return (
    <header className="flex min-h-5 items-center justify-between gap-2">
      <span data-testid="approval-state" className="text-xs font-medium text-muted-foreground">{stateWord}</span>
      <RiskChipView tier={tier} hint={hint} />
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
        <Button size="sm" variant="secondary" data-testid="approval-review" data-review disabled={disabled || allowDisabled} className={cn(SLOT, 'border-error/70 text-error-foreground hover:bg-error-surface')} onClick={click}>
          {SERIOUS_APPROVAL.copy.review}</Button>
      ) : (
        <Button size="sm" data-testid="approval-allow" className={SLOT} disabled={disabled || allowDisabled} onClick={click}>{allowLabel}</Button>
      )}
    </div>
  );
}
