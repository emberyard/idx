import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
/**
 * `on-primary`: a hint sitting on a primary (accent) fill, e.g. inside the primary button.
 * ticket 1175 (polish X9): the tooltip is a popover now and uses the default tone. `on-inverse` is kept one release as an alias of `on-primary`
 * (its last caller sits on a primary button; the Home page it belongs to is replaced by the Inbox page, wave 2 lane B).
 * `size="sm"` (X15): 16 tall, 12/16 tabular, for a hint INSIDE a 28 px control (Allow [1], Deny [3]); the default 20 is for everywhere else.
 */
export const KBD_VARIANTS = ['default', 'on-primary', 'on-inverse'] as const;
export const KBD_SIZE_TOKENS = { md: 'kbd', sm: 'kbd-sm' } as const;
export function Kbd({ keys, tone = 'default', size = 'md', className }: { keys: string; tone?: 'default' | 'on-primary' | 'on-inverse'; size?: 'md' | 'sm'; className?: string | undefined }) {
  return (
    <kbd data-kit="kbd" data-variant={tone} data-size={size} className={cn(
      'inline-flex items-center justify-center rounded-sm px-1 font-sans',
      size === 'sm' ? 'h-kbd-sm min-w-kbd-sm text-caption tabular-nums' : 'h-kbd min-w-kbd text-xs',
      tone === 'on-primary' ? 'text-primary-foreground/65' : tone === 'on-inverse' ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-overlay-hover text-muted-foreground',
      className,
    )}>
      {formatShortcut(keys)}
    </kbd>
  );
}
