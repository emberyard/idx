import { cn } from '../lib/cn';
import { formatShortcut } from '../lib/format';
/** `on-primary`: a hint sitting on a primary (accent) fill, e.g. inside the primary button. */
export function Kbd({ keys, tone = 'default' }: { keys: string; tone?: 'default' | 'on-primary' }) {
  return (
    <kbd className={cn(
      'inline-flex h-kbd min-w-kbd items-center justify-center rounded-sm px-1 font-sans text-xs',
      tone === 'on-primary' ? 'bg-primary-foreground/20 text-primary-foreground' : 'bg-muted text-muted-foreground',
    )}>
      {formatShortcut(keys)}
    </kbd>
  );
}
