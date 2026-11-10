import { MODE_BARS, modeTone, permissionModeInfo, type ModeTone } from '#config';
import { cn } from '../lib/cn';

/**
 * ticket 1171: the ONE place a permission mode gets its colour classes. Every surface that shows a mode (composer chip, mode menu row, chat
 * settings row, sidebar chat and project rows, header chip, Settings) reads them from here, so the same mode is the same colour
 * everywhere. Bypass is `danger` (red: stop and read, a mode that never stops to ask); every other mode is ink. Amber is never a mode:
 * amber means Needs you. `modeTone` (config) decides which mode is red; this file only turns the tone into classes.
 * A mode is never shown by colour alone: each place also draws the mode's own icon, its word, and the bars glyph below.
 */
export const MODE_TONE_CLASS: Readonly<Record<ModeTone, { /** Text and icon colour only (a row, a line). */ text: string; /** A filled chip. */ chip: string; /** A menu row: text plus every icon inside it. */ row: string }>> = {
  danger: { text: 'text-danger-text', chip: 'bg-danger-surface text-danger-text [&_svg]:text-danger-text', row: 'text-danger-text [&_svg]:text-danger-text' },
  ink: { text: '', chip: '', row: '' },
};

/** The classes for a mode in one of the three shapes. */
export function modeClass(mode: string, shape: 'text' | 'chip' | 'row'): string {
  return MODE_TONE_CLASS[modeTone(mode)][shape];
}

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
