import { Check, X } from 'lucide-react';
import { cn } from '../lib/cn';
import { Loader } from '../ui/Loader';

/** A check's state by SHAPE (a still ring, a tick, a cross) and always beside its word; colour only backs it up. */
export function CheckGlyph({ kind, className }: { kind: 'pending' | 'pass' | 'fail'; className?: string }) {
  return (
    <span data-testid="check-glyph" data-glyph={kind} className={cn('inline-flex size-icon-status shrink-0 items-center justify-center', className)}>
      {kind === 'pending' ? <Loader still /> : kind === 'pass' ? <Check aria-hidden className="size-icon-status text-success-foreground" /> : <X aria-hidden className="size-icon-status text-error-foreground" />}
    </span>
  );
}
