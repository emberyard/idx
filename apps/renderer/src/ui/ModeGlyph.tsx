import { MODE_BARS, permissionModeInfo } from '#config';
import { cn } from '../lib/cn';

/**
 * The 4-bar exposure glyph: a mode fills `step` of the bars (Plan only none, Ask first one, Accept edits two, Auto three, Bypass all four).
 * It paints in `currentColor`, so it takes the colour of the chip or row around it, and it is decoration for sight only (the word says it).
 */
export function ModeGlyph({ mode, className }: { mode: string; className?: string | undefined }) {
  const { step } = permissionModeInfo(mode as Parameters<typeof permissionModeInfo>[0]);
  return (
    <span aria-hidden data-mode-bars={step} className={cn('inline-flex h-2.5 shrink-0 items-end gap-px', className)}>
      {Array.from({ length: MODE_BARS }, (_, i) => (
        <span key={i} data-on={i < step ? '' : undefined}
          className={cn('w-0.5 rounded-full bg-current', i === 0 ? 'h-1' : i === 1 ? 'h-1.5' : i === 2 ? 'h-2' : 'h-2.5', i >= step && 'opacity-30')} />
      ))}
    </span>
  );
}
