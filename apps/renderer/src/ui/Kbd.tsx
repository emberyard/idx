import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
/**
 * `on-primary`: a hint sitting on a primary (accent) fill, e.g. inside the primary button.
 * `on-inverse` (ticket 218): on a tooltip, which is the foreground colour as a fill (light in the dark theme): the default hint
 * was 1.6:1 there.
 */
export function Kbd({ keys, tone = 'default', className }: { keys: string; tone?: 'default' | 'on-primary' | 'on-inverse'; className?: string | undefined }) {
  return (
    <kbd className={cn(
      'inline-flex h-kbd min-w-kbd items-center justify-center rounded-sm px-1 font-sans text-xs',
      tone === 'on-primary' ? 'bg-primary-foreground/20 text-primary-foreground' : tone === 'on-inverse' ? 'bg-background/15 text-background' : 'bg-muted text-muted-foreground',
      className,
    )}>
      {formatShortcut(keys)}
    </kbd>
  );
}
