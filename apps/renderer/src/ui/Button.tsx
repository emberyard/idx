import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';
import { Loader } from './Loader';

export type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'ghost-muted' | 'secondary' | 'destructive';
export type ButtonSize = 'md' | 'sm' | 'xs';

/**
 * ticket 1175 (polish P0, POLISH-SPEC R7 / R12): ONE state system for every button.
 *   rest      the variant's own fill
 *   hover     `overlay-hover`   (primary: `primary-hover`)
 *   pressed   `overlay-pressed` (primary: `primary-pressed`), never an opacity change
 *   focus     the shared 2 px `focus` ring, 2 px outside (`focus-ring`), keyboard only
 *   selected  `aria-pressed="true"`: `overlay-selected` + strong text
 *   disabled  content at the disabled opacity, no hover, no pointer; a disabled primary is NOT primary-coloured (a quiet `overlay-hover` fill)
 *   hint      a Kbd inside a button is 16 tall (`kbd-sm`, 12/16 tabular); 20 is for everywhere else
 *   loading   `loading`: a 12 px Loader in place of the leading icon, width unchanged
 * Hover and pressed never change size, weight, border width or padding.
 */
const base =
  'inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-quick focus-ring ' +
  'disabled:pointer-events-none disabled:opacity-(--idx-effect-disabled-opacity) ' +
  'aria-pressed:bg-overlay-selected aria-pressed:text-foreground-strong ' +
  '[&_svg]:size-icon [&_svg]:shrink-0 [&_kbd]:h-kbd-sm [&_kbd]:min-w-kbd-sm [&_kbd]:text-caption [&_kbd]:tabular-nums';
const variants: Record<ButtonVariant, string> = {
  // A disabled primary (an empty message box's Send) is a quiet muted fill, never the ink button at 64% (that read as nearly enabled).
  primary: 'bg-primary text-primary-foreground shadow-none hover:bg-primary-hover active:bg-primary-pressed aria-pressed:bg-primary-pressed aria-pressed:text-primary-foreground disabled:bg-overlay-hover disabled:text-subtle-foreground disabled:opacity-100',
  outline: 'state-layer border border-input bg-popover text-foreground [&_svg]:text-muted-foreground',
  ghost: 'text-foreground hover:bg-overlay-hover active:bg-overlay-pressed [&_svg]:text-muted-foreground',
  'ghost-muted': 'text-muted-foreground hover:bg-overlay-hover hover:text-foreground active:bg-overlay-pressed',
  secondary: 'state-layer bg-secondary text-foreground',
  destructive: 'bg-error text-error-contrast hover:bg-error/90 active:bg-error/80 disabled:bg-overlay-hover disabled:text-subtle-foreground disabled:opacity-100',
};
const sizes: Record<ButtonSize, string> = {
  md: 'h-control rounded-control px-3 text-sm',
  sm: 'h-control-sm rounded-control px-2 text-sm',
  xs: 'h-control-xs rounded-md px-2 text-xs [&_svg]:size-icon-sm',
};
const iconSizes: Record<ButtonSize, string> = { md: 'size-control', sm: 'size-control-sm', xs: 'size-control-xs' };

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a Loader in place of the leading icon and ignores clicks. The width does not change. */
  loading?: boolean;
}
export function Button({ variant = 'primary', size = 'md', loading = false, className, type = 'button', children, ...rest }: ButtonProps) {
  return (
    <button type={type} className={cn(base, variants[variant], sizes[size], className)} data-loading={loading || undefined} aria-busy={loading || undefined} {...rest}>
      {loading ? <span data-button-loader aria-hidden className="inline-grid size-icon shrink-0 place-items-center"><Loader className="size-icon-status! text-current!" /></span> : null}
      {loading ? <span data-button-label>{children}</span> : children}
    </button>
  );
}

export interface IconButtonProps extends Omit<ButtonProps, 'aria-label'> {
  label: string;
  shape?: 'square' | 'round';
}
export function IconButton({ label, variant = 'ghost', size = 'md', shape = 'square', className, ...rest }: IconButtonProps) {
  return (
    <Button
      aria-label={label}
      variant={variant}
      size={size}
      className={cn('px-0', iconSizes[size], shape === 'round' ? 'rounded-full' : 'rounded-control', className)}
      {...rest}
    />
  );
}
