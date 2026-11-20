import { APPROVAL_FLOW, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { RISK_RULE } from '@idx/tokens';
import { OctagonAlert, Shield, TriangleAlert, type LucideIcon } from 'lucide-react';
import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { guardKeyboard } from '../chat/cardFocus';
import { HoldAllow } from '../chat/HoldAllow';
import { cn } from '../lib/cn';
import { Button, Card } from '../ui';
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
  return (
    <span data-testid="approval-risk" data-risk-chip={tier} data-risk-icon={rule.icon} {...(hint ? { title: hint } : {})}
      className={cn('inline-flex h-badge shrink-0 items-center gap-1 rounded-sm bg-overlay-hover px-1.5 type-caption font-medium tabular-nums', rule.className)}>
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
 * The card (the kit's `Card`). One treatment in light and dark (fill and the card hairline). Risk is the chip, never a coloured rail.
 * `data-accent` stays as a data attribute for tests and scripts. It does not paint the card.
 */
export const CardFrame = forwardRef<HTMLElement, CardFrameProps>(function CardFrame({ tier, variant = 'full', enter = false, className, children, ...rest }, ref) {
  return (
    <Card ref={ref as never} shape="transcript" role="group" tabIndex={-1} data-variant={variant} data-risk={tier} data-accent={tier === 'high' ? 'danger' : 'needs'} {...rest}
      className={cn('group/perm relative outline-none focus-ring', enter && 'animate-message-in', className)}>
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
