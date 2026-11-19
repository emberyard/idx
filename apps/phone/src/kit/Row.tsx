import type { AnchorHTMLAttributes, ButtonHTMLAttributes, HTMLAttributes, LabelHTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

/**
 * IDX-1164 (K4): the phone web Row, a plain function component (no hooks, no context): it draws today's `.row` classes. `list` is a chat or project row,
 * `setting` a row that stacks its content (a setting, a usage account), `selectable` a choice you pick (the mode and question options), `nav` a row that
 * opens something (it ends in a chevron). `size` `md` is one line (56), `lg` two lines (64, `.row-two`).
 */
export const ROW_VARIANTS = ['list', 'setting', 'selectable', 'nav'] as const;
export type RowVariant = (typeof ROW_VARIANTS)[number];
export const ROW_SIZES = { md: 56, lg: 64 } as const;
export type RowSize = keyof typeof ROW_SIZES;

interface RowLook { variant?: RowVariant | undefined; size?: RowSize | undefined; /** The row is a card (a tappable action: New sandbox, a folder). */ action?: boolean | undefined; /** The row holds a switch. */ toggle?: boolean | undefined; /** A snoozed chat's row. */ snoozed?: boolean | undefined }
const rowClass = ({ variant = 'list', size = 'md', action, toggle, snoozed }: RowLook, extra?: string): string =>
  variant === 'selectable' ? cx('choice', extra) : cx('row', size === 'lg' && 'row-two', variant === 'setting' && 'row-column', action && 'row-action', toggle && 'toggle', snoozed && 'row-snoozed', extra);
const marks = ({ variant = 'list', size = 'md' }: RowLook) => ({ 'data-kit': 'row', 'data-variant': variant, 'data-size': size }) as const;

export function Row({ variant, size, action, toggle, snoozed, className, ...rest }: RowLook & HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={rowClass({ variant, size, action, toggle, snoozed }, className)} {...marks({ variant, size })} />;
}
export function RowItem({ variant, size, action, toggle, snoozed, className, ...rest }: RowLook & HTMLAttributes<HTMLLIElement>) {
  return <li {...rest} className={rowClass({ variant, size, action, toggle, snoozed }, className)} {...marks({ variant, size })} />;
}
export function RowLink({ variant = 'nav', size, action, className, children, ...rest }: RowLook & AnchorHTMLAttributes<HTMLAnchorElement>) {
  return <a {...rest} className={rowClass({ variant, size, action }, className)} {...marks({ variant, size })}>{children}</a>;
}
export function RowButton({ variant = 'nav', size, action, className, type = 'button', ...rest }: RowLook & ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} {...rest} className={rowClass({ variant, size, action }, className)} {...marks({ variant, size })} />;
}
/** A row that is a `<label>` around a switch (Settings ▸ Alerts). */
export function RowLabel({ variant = 'setting', size, toggle, className, ...rest }: RowLook & LabelHTMLAttributes<HTMLLabelElement>) {
  return <label {...rest} className={rowClass({ variant: variant === 'setting' ? 'list' : variant, size, toggle }, className)} {...marks({ variant, size })} />;
}
/** A summary line of a disclosure that looks like a row (a changed file). The disclosure button, not a `<summary>`. */
export function RowSummary({ className, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} {...rest} data-fold-summary className={cx('row', className)} data-kit="row" data-variant="list" data-size="md" />;
}

type Part = { as?: 'span' | 'div' | 'p' | 'b' | 'small' };
const part = (cls: string, tag: 'span' | 'div' = 'span') => {
  const Comp = ({ as, className, ...rest }: Part & HTMLAttributes<HTMLElement>) => {
    const El = (as ?? tag) as 'span';
    return <El {...rest} className={cx(cls, className)} />;
  };
  return Comp;
};
export const RowMain = part('row-main');
/** The main column of a row that is itself a link (a snoozed chat's title and when it returns). */
export function RowMainLink({ className, ...rest }: AnchorHTMLAttributes<HTMLAnchorElement>) { return <a {...rest} className={cx('row-main', className)} />; }
export const RowTitle = part('row-title');
export const RowSub = part('row-sub');
export const RowDetail = part('row-detail');
export const RowValue = part('row-value');
export const RowText = part('row-label');
export const RowLead = part('row-lead');
const META = part('row-meta');
/** The quiet line under a title: parts joined by a dot. `wrap` lets it fold to a second line. */
export function RowMeta({ wrap, className, ...rest }: { wrap?: boolean } & HTMLAttributes<HTMLElement>) {
  return <META {...rest} className={cx(wrap && 'row-meta-wrap', className)} />;
}
/** The first sentence of a finished answer; `danger` when the chat stopped with an error. */
export function RowSummaryText({ danger, className, ...rest }: { danger?: boolean } & HTMLAttributes<HTMLElement>) {
  return <span {...rest} className={cx('row-summary', danger && 'word-danger', className)} />;
}
export const RowPr = part('row-pr');
/** The dot at a row's right edge: an unread reply (ink) or a failed chat (red). Never colour alone: the row says the same in words. */
export function RowFlag({ kind }: { kind: 'unread' | 'danger' }) {
  return <span className={cx('row-flag', kind === 'danger' ? 'flag-danger' : 'flag-unread')} aria-hidden />;
}
/** The state dot at a row's left edge (the Project screen's list). */
export function RowDot({ dot }: { dot: string }) {
  return <span className={cx('row-dot', dot)} aria-hidden />;
}
export type { ReactNode };
