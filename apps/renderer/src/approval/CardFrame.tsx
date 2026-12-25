import { APPROVAL_FLOW, SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { RISK_RULE } from '@idx/tokens';
import { OctagonAlert, Shield, TriangleAlert, type LucideIcon } from 'lucide-react';
import { forwardRef, type HTMLAttributes, type ReactNode } from 'react';
import { guardKeyboard } from '../chat/cardFocus';
import { HoldAllow } from '../chat/HoldAllow';
import { cn } from '../lib/cn';
import { Button, Card, Tooltip } from '../ui';
import { railProps } from '../ui/attentionVisual';
import { type RiskTier } from './riskWord';

/**
 * ticket 1166, 2032: the frame every waiting card shares (a request, a question, a plan, a form) and the ship confirms (commit on a protected
 * branch, push, open a pull request, re-run checks, send a fix again): the rail, the top line with the risk in words, the title, the body, and
 * the answer row with its fixed slots (the way back on the left, Allow / Review / Hold rightmost).
 */

/** Icon named by the risk table (low shield, medium triangle, high octagon). */
const RISK_ICON: Record<(typeof RISK_RULE)[RiskTier]['icon'], LucideIcon> = { shield: Shield, triangle: TriangleAlert, octagon: OctagonAlert };

/** What a card is about: a request by its risk, a question, plan or form (`ask`), or a fact that stands in the way (`note`: a plan limit). */
export type CardTone = RiskTier | 'ask' | 'note';
/** Every waiting card has the bar of "needs you"; only High risk is red. The word at the top always says which. */
const RAIL: Record<CardTone, 'needs' | 'high'> = { low: 'needs', medium: 'needs', ask: 'needs', note: 'needs', high: 'high' };
const EDGE: Record<CardTone, 'attn' | 'danger' | undefined> = { low: undefined, medium: 'attn', ask: 'attn', note: undefined, high: 'danger' };

export interface CardFrameProps extends Omit<HTMLAttributes<HTMLElement>, 'className' | 'children'> {
  tier: CardTone;
  /** `full` is the card in the chat; `row` the Inbox's. */
  variant?: 'full' | 'row';
  /** The card rises in once (a request that arrived live). */
  enter?: boolean;
  className?: string;
  children: ReactNode;
}

/**
 * ticket 2032: the one card of everything a chat waits on: a request, a question, a plan, a form, a stopped chat. On the message box it is one
 * surface with it (styles.css `request-card`). `data-stripe` and `data-accent` stay for tests and scripts.
 */
export const CardFrame = forwardRef<HTMLElement, CardFrameProps>(function CardFrame({ tier, variant = 'full', enter = false, className, style, children, ...rest }, ref) {
  const row = variant === 'row';
  return (
    <Card ref={ref as never} variant={row ? 'raised' : 'plain'} padded={row} shape="transcript" role="group" tabIndex={-1} data-variant={variant} {...(tier === 'ask' || tier === 'note' ? {} : { 'data-risk': tier })} data-stripe={tier} data-accent={tier === 'high' ? 'danger' : 'needs'} {...rest}
      {...railProps(RAIL[tier], style)} data-edge={EDGE[tier]} {...(row ? {} : { 'data-request-card': '', 'data-reveal-group': '' })}
      className={cn('group/perm relative outline-none focus-ring', row ? 'pl-5' : 'request-card', enter && 'animate-message-in', className)}>
      {children}
    </Card>
  );
});

/** The risk in words at the top of a card: the risk icon and "High risk" in the risk ink. Never colour alone. */
export function RiskLabel({ tier, hint, lead, className = 'group-label' }: { tier: RiskTier; hint?: string | undefined; /** Said before it, in the same ink ("Chat stopped"). */ lead?: string | undefined; className?: string }) {
  const rule = RISK_RULE[tier];
  const Icon = RISK_ICON[rule.icon];
  const label = (
    <span data-testid="approval-risk" data-risk-chip={tier} data-risk-icon={rule.icon} data-risk-label {...(hint ? { 'aria-description': hint } : {})}
      className={cn('inline-flex items-center', className === 'group-label' ? 'gap-1.5' : 'gap-2', className, rule.className)}>
      <Icon aria-hidden className="size-icon-status shrink-0" />{lead ? `${lead} · ` : ''}{APPROVAL_FLOW.copy.risk[tier]}
    </span>
  );
  return hint ? <Tooltip label={hint}>{label}</Tooltip> : label;
}

/** The top line of a card: what kind of ask it is on the left, who asks on the right. */
export function CardKind({ children, who, count }: { children: ReactNode; who?: ReactNode; /** "Question 2 of 4", beside who asks. */ count?: ReactNode }) {
  return (
    <div data-kicker className="flex min-h-5 min-w-0 shrink-0 items-center gap-2">
      {children}
      <span className="min-w-0 flex-1" />
      {count}
      {who ? <span data-card-who className="min-w-0 truncate type-meta text-subtle-foreground">{who}</span> : null}
    </div>
  );
}

/** Head of a card: its top line, then one plain title that says what runs and where. */
export function FrameHead({ tier, title, hint, who, lead }: { tier: RiskTier; title: ReactNode; hint?: string | undefined; who?: ReactNode; lead?: string | undefined }) {
  return (
    <header className="flex min-w-0 shrink-0 flex-col gap-2">
      <CardKind who={who}><RiskLabel tier={tier} hint={hint} lead={lead} className="request-kind" /></CardKind>
      <h3 data-headline className="type-verb min-w-0 break-words text-foreground">{title}</h3>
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
      <Button size="md" variant="secondary" data-testid="approval-not-now" className={SLOT} disabled={disabled} onClick={onNotNow}>{notNowLabel}</Button>
      {state === 'review' ? (
        <HoldAllow armed={armed} disabled={disabled ?? false} className={SLOT} onDone={onHoldDone} />
      ) : tier === 'high' && state === 'idle' ? (
        <Button size="md" variant="primary" data-testid="approval-review" data-review disabled={disabled || allowDisabled} className={SLOT} onClick={click}>
          {SERIOUS_APPROVAL.copy.review}</Button>
      ) : (
        <Button size="md" variant="primary" data-testid="approval-allow" className={SLOT} disabled={disabled || allowDisabled} onClick={click}>{allowLabel}</Button>
      )}
    </div>
  );
}
