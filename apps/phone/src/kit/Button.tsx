import type { AnchorHTMLAttributes, ButtonHTMLAttributes, ReactNode } from 'react';
import { cx } from './cx';

/**
 * IDX-1164 (K4): the phone web Button. It draws the CSS classes the app already had (`.btn`, `.btn-primary`, ...), so the look is unchanged; the
 * variant and size tables below ARE the manifest `kitContract.test.tsx` compares with `KIT.Button` for `phone-web`.
 * `ghost` and `quiet` share one look on the phone (no fill, ink text): the contract keeps both names so one word means the same on every surface.
 */
export const BUTTON_VARIANTS = ['primary', 'secondary', 'ghost', 'quiet', 'danger'] as const;
export type ButtonVariant = (typeof BUTTON_VARIANTS)[number];
/** Heights in pt: every control is at least 44 (`--touch`); `big` is the iPhone's 50 pt full-width action. */
export const BUTTON_SIZES = { regular: 44, big: 50 } as const;
export type ButtonSize = keyof typeof BUTTON_SIZES;

export const ICON_BUTTON_VARIANTS = ['ghost', 'quiet', 'subtle', 'danger'] as const;
export type IconButtonVariant = (typeof ICON_BUTTON_VARIANTS)[number];
export const ICON_BUTTON_SIZES = { regular: 44 } as const;

const VARIANT_CLASS: Record<ButtonVariant, string> = { primary: 'btn btn-primary', secondary: 'btn', ghost: 'btn btn-quiet', quiet: 'btn btn-quiet', danger: 'btn btn-danger' };

interface Look {
  variant?: ButtonVariant | undefined;
  size?: ButtonSize | undefined;
  /** Tighter side padding and the subhead size; the height stays 44. */
  small?: boolean | undefined;
  /** Full width of its container. */
  wide?: boolean | undefined;
  /** The Inbox card's Later: pushed to the left edge of the action row, outlined. */
  later?: boolean | undefined;
  /** Does not stretch across a column (sits at its content width, at the start). */
  start?: boolean | undefined;
  /** The press-and-hold button (a fill runs while held); `holding` while the finger is down. */
  hold?: boolean | undefined;
  holding?: boolean | undefined;
}
const look = ({ variant = 'secondary', size = 'regular', small, wide, later, start, hold, holding }: Look, extra?: string): string =>
  cx(VARIANT_CLASS[variant], size === 'big' && 'btn-big', small && 'btn-small', wide && 'btn-wide', later && 'btn-later', start && 'btn-secondary', hold && 'btn-hold', holding && 'is-holding', extra);

export type ButtonProps = Look & Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & { children?: ReactNode };

export function Button({ variant = 'secondary', size = 'regular', small, wide, later, start, hold, holding, className, type = 'button', children, ...rest }: ButtonProps) {
  return <button type={type} {...rest} className={look({ variant, size, small, wide, later, start, hold, holding }, className)} data-kit="button" data-variant={variant} data-size={size}>{children}</button>;
}

export type ButtonLinkProps = Look & Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'children'> & { children?: ReactNode };
/** A link that looks like a Button (Try again to the Inbox, Pair again, New chat). */
export function ButtonLink({ variant = 'secondary', size = 'regular', small, wide, later, start, className, children, ...rest }: ButtonLinkProps) {
  return <a {...rest} className={look({ variant, size, small, wide, later, start }, className)} data-kit="button" data-variant={variant} data-size={size}>{children}</a>;
}

/** A text action inside a card or bar (Copy, Show more): ink-link colour, 44 pt hit area, no fill. */
export function LinkButton({ className, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} {...rest} className={cx('link-btn', className)} data-kit="button" data-variant="quiet" data-size="regular" />;
}

/** A button whose whole look is its own class (the jump-to-latest pill, the clear text in a search field, a code block's Copy): still one kit element, never a raw `<button>`. */
export function BareButton({ className, type = 'button', ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return <button type={type} {...rest} className={className} data-kit="button" data-variant="ghost" data-bare="" />;
}

export type IconButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'children'> & {
  variant?: IconButtonVariant;
  /** The round send / stop / dictate button of the message box. */
  round?: 'primary' | 'quiet';
  children?: ReactNode;
  /** A required name: an icon alone is never a label. */
  'aria-label': string;
};
const ICON_CLASS: Record<IconButtonVariant, string> = { ghost: 'icon-btn icon-btn-ink', quiet: 'icon-btn', subtle: 'icon-btn icon-btn-tint', danger: 'icon-btn icon-btn-danger' };
export function IconButton({ variant = 'quiet', round, className, type = 'button', children, ...rest }: IconButtonProps) {
  const cls = round ? `round-btn round-${round}` : ICON_CLASS[variant];
  return <button type={type} {...rest} className={cx(cls, className)} data-kit="icon-button" data-variant={variant} data-size="regular" data-round={round}>{children}</button>;
}
/** The same look on a link (Settings and New chat in the Inbox bar). */
export function IconLink({ variant = 'quiet', className, children, ...rest }: Omit<AnchorHTMLAttributes<HTMLAnchorElement>, 'children'> & { variant?: IconButtonVariant; children?: ReactNode; 'aria-label': string }) {
  return <a {...rest} className={cx(ICON_CLASS[variant], className)} data-kit="icon-button" data-variant={variant} data-size="regular">{children}</a>;
}
