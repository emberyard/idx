import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';

export type ButtonVariant = 'primary' | 'outline' | 'ghost' | 'ghost-muted' | 'secondary' | 'destructive';
export type ButtonSize = 'md' | 'sm' | 'xs';

const base =
  'inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-quick ' +
  'active:scale-(--idx-motion-press-scale) disabled:pointer-events-none disabled:opacity-(--idx-effect-disabled-opacity) ' +
  'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring ' +
  '[&_svg]:size-icon [&_svg]:shrink-0';
const variants: Record<ButtonVariant, string> = {
  // ticket 82: a disabled primary (an empty composer's Send) is a quiet muted fill, not the ink button at 64% that read
  // as nearly enabled.
  primary: 'focus-visible:ring-offset-2 focus-visible:ring-offset-background bg-primary text-primary-foreground shadow-control-highlight hover:bg-primary-hover disabled:bg-muted disabled:text-subtle-foreground disabled:opacity-100 disabled:shadow-none',
  outline: 'border border-input bg-popover text-foreground hover:bg-hover [&_svg]:text-muted-foreground',
  ghost: 'text-foreground hover:bg-hover [&_svg]:text-muted-foreground',
  'ghost-muted': 'text-muted-foreground hover:bg-hover hover:text-foreground',
  secondary: 'bg-secondary text-foreground hover:bg-hover',
  destructive: 'bg-error text-error-contrast hover:bg-error/90',
};
const sizes: Record<ButtonSize, string> = {
  md: 'h-control rounded-control px-3 text-sm',
  sm: 'h-control-sm rounded-control px-2.5 text-sm',
  xs: 'h-control-xs rounded-md px-2 text-xs [&_svg]:size-icon-sm',
};
const iconSizes: Record<ButtonSize, string> = { md: 'size-control', sm: 'size-control-sm', xs: 'size-control-xs' };

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
}
export function Button({ variant = 'primary', size = 'md', className, type = 'button', ...rest }: ButtonProps) {
  return <button type={type} className={cn(base, variants[variant], sizes[size], className)} {...rest} />;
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
