import type { HTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// IDX-1164 (K4): the phone web's surfaces: Card, Notice (with its banner placement), Badge and the two chips of the shared widgets (risk, status). Each one draws the
// CSS classes the app already had. The variant tables are the manifest `kitContract.test.tsx` compares with the contract in `@idx/tokens`.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------

/** Card: `plain` is today's `.card`, `raised` the same on the elevated fill, `alert` the card with a risk edge (`risk` medium amber, high red). */
export const CARD_VARIANTS = ['plain', 'raised', 'alert'] as const;
export type CardVariant = (typeof CARD_VARIANTS)[number];
export const CARD_SIZES = { md: 16 } as const;
export type CardRisk = 'low' | 'medium' | 'high';

export interface CardProps extends HTMLAttributes<HTMLElement> {
  variant?: CardVariant;
  as?: 'section' | 'article' | 'div';
  /** The approval card's tool-request frame (`card-risk`), edge by risk. Implies `alert` for medium and high. */
  risk?: CardRisk;
  /** A question card (the options and an answer field). */
  question?: boolean;
  /** A confirm sheet's red edge. */
  serious?: boolean;
}
export function Card({ variant, as = 'section', risk, question, serious, className, ...rest }: CardProps) {
  const v: CardVariant = variant ?? (risk === 'medium' || risk === 'high' ? 'alert' : 'plain');
  const El = as;
  return <El {...rest} className={cx('card', risk && `card-risk card-${risk}`, question && 'card-question', serious && 'card-serious', className)} data-kit="card" data-variant={v} data-size="md" data-risk={risk} />;
}
export function CardHead({ className, ...rest }: HTMLAttributes<HTMLDivElement>) { return <div {...rest} className={cx('card-head', className)} />; }
/** The part of a card that scrolls when the card is taller than its dock. */
export function CardScroll({ className, ...rest }: HTMLAttributes<HTMLDivElement>) { return <div {...rest} className={cx('card-scroll', className)} />; }

/** Notice: a quiet line of help (`info`), a problem line (`error`), or a line that needs a decision (`warning`, `action`). `banner` is the full-width strip at the top of a screen. */
export const NOTICE_VARIANTS = ['info', 'warning', 'error', 'action'] as const;
export type NoticeVariant = (typeof NOTICE_VARIANTS)[number];
export const NOTICE_SIZES = { md: 44 } as const;
export interface NoticeProps extends HTMLAttributes<HTMLElement> {
  variant?: NoticeVariant;
  as?: 'p' | 'div' | 'small' | 'span' | 'section';
  center?: boolean;
  /** The strip at the top of a screen (offline, an error): `banner`, or `banner-error` for an error. */
  banner?: boolean;
}
export function Notice({ variant = 'info', as, center, banner, className, ...rest }: NoticeProps) {
  const El = (as ?? (banner ? 'div' : 'p')) as 'p';
  const cls = banner ? cx('banner', variant === 'error' && 'banner-error') : cx('notice', variant === 'error' && 'notice-error', center && 'notice-center');
  return <El {...rest} className={cx(cls, className)} data-kit="notice" data-variant={variant} data-size="md" />;
}

/** Badge: a small word on a tinted fill (a state, a mode). Shape and word, never colour alone. */
export const BADGE_VARIANTS = ['neutral', 'ok', 'attn', 'danger'] as const;
export type BadgeVariant = (typeof BADGE_VARIANTS)[number];
export const BADGE_SIZES = { md: 22 } as const;
/** The chat states the Inbox rows name (`.tag-<status>`), the mode badge (`.tag-mode`) and the unread "New reply" mark. */
export type BadgeStatus = 'working' | 'needs_you' | 'error' | 'new' | 'mode';
const BADGE_STATUS_VARIANT: Record<BadgeStatus, BadgeVariant> = { working: 'neutral', needs_you: 'attn', error: 'danger', new: 'neutral', mode: 'neutral' };
export function Badge({ variant, status, className, ...rest }: { variant?: BadgeVariant; status?: BadgeStatus } & HTMLAttributes<HTMLSpanElement>) {
  const v = variant ?? (status ? BADGE_STATUS_VARIANT[status] : 'neutral');
  return <span {...rest} className={cx('tag', status && `tag-${status}`, !status && v === 'ok' && 'tag-ok', v === 'danger' && status === 'mode' && 'tag-danger', className)} data-kit="badge" data-variant={v} data-size="md" />;
}

/** The risk chip of the shared widgets: Low (grey), Medium (amber), High (red), or a quiet word for a question or a plan. Icon-free on the web; the word carries it. */
export type RiskLevel = 'low' | 'medium' | 'high' | 'quiet';
const RISK_VARIANT: Record<RiskLevel, BadgeVariant> = { low: 'neutral', medium: 'attn', high: 'danger', quiet: 'neutral' };
export function RiskChip({ risk, children, ...rest }: { risk: RiskLevel; children: ReactNode } & HTMLAttributes<HTMLSpanElement>) {
  return <span data-testid="risk-pill" {...rest} className={cx('pill', `pill-${risk}`)} data-kit="badge" data-variant={RISK_VARIANT[risk]} data-size="md" data-widget="risk-chip" data-risk={risk}>{children}</span>;
}
