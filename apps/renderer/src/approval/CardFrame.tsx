import { APPROVAL_FLOW, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { guardKeyboard } from '../chat/cardFocus';
import { HoldAllow } from '../chat/HoldAllow';
import { riskIcon } from '../chat/risk';
import { cn } from '../lib/cn';
import { Button, Card } from '../ui';
import { type RiskTier, tierLevel } from './riskWord';

/**
 * ticket 1166 (wave 5): the approval card's frame, taken out of `ApprovalCard` so the ship confirms (commit on a protected branch, push, open a
 * pull request, re-run checks, send a fix again) are drawn by the same component: the rail, the head with the risk chip, the headline, the
 * consequence, the body and the answer row with its fixed slots (Deny / Not now on the left, Allow / Review / Hold rightmost).
 * `ApprovalCard` renders its own section through `CardFrame` and its chip through `RiskChipView`; nothing about how it looks or behaves changed.
 */

/** ticket 1183: one chip fill for every tier; the tier shows in the icon and the word (amber while it waits, red for High), never in a tinted box. */
const CHIP: Record<RiskTier, string> = {
  low: 'text-muted-foreground',
  medium: 'text-attn-text',
  high: 'text-danger-text',
};

/** The risk chip: shape (icon) plus word, never colour alone. */
export function RiskChipView({ tier, hint }: { tier: RiskTier; hint?: string | undefined }) {
  const Icon = riskIcon(tierLevel(tier));
  return (
    <span data-testid="approval-risk" data-risk-chip={tier} {...(hint ? { title: hint } : {})}
      className={cn('inline-flex h-badge shrink-0 items-center gap-1 rounded-sm bg-overlay-hover px-1.5 type-caption font-medium tabular-nums', CHIP[tier])}>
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

/**
 * The card (the kit's `Card`). Change 20: radius xl, card fill, one attn rail the width of the focus ring (the same rail on every tier; red stays in the High risk chip).
 * In dark the card's other edges stay transparent. `data-accent` stays as a data attribute for tests and scripts.
 */
export const CardFrame = forwardRef<HTMLElement, CardFrameProps>(function CardFrame({ tier, variant = 'full', enter = false, className, children, ...rest }, ref) {
  return (
    <Card ref={ref as never} role="group" tabIndex={-1} data-variant={variant} data-risk={tier} data-accent={tier === 'high' ? 'danger' : 'needs'} data-attn-edge="" {...rest}
      className={cn(
        'group/perm relative outline-none focus-ring',
        // The chat card is centred in the reading column. The inbox row stays full width.
        variant === 'full' && 'mx-auto w-full max-w-lg',
        enter && 'animate-message-in',
        className,
      )}>
      {children}
    </Card>
  );
});

/** Head of a card: the title (14/600) on the left, the risk chip on the right. The state word ("Needs you") is gone: the Inbox column and the transcript say it. */
export function FrameHead({ tier, title, hint }: { tier: RiskTier; title: ReactNode; hint?: string | undefined }) {
  return (
    <header className="flex min-h-5 items-start justify-between gap-3">
      <h3 data-headline className="card-title approval-title min-w-0">{title}</h3>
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
        <Button size="sm" variant="secondary" data-testid="approval-review" data-review disabled={disabled || allowDisabled} className={SLOT} onClick={click}>
          {SERIOUS_APPROVAL.copy.review}</Button>
      ) : (
        <Button size="sm" data-testid="approval-allow" className={SLOT} disabled={disabled || allowDisabled} onClick={click}>{allowLabel}</Button>
      )}
    </div>
  );
}
