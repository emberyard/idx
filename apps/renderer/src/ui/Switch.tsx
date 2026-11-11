import type { InputHTMLAttributes } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 638 (panels audit F10): the one On/Off control for every boolean setting, native-style (track + thumb), always at the row's end,
 * with the label on the left. Replaces the segmented On | Off / Off | On pairs (two orders, so reading by position landed on the wrong value)
 * and the bare checkboxes. It is a real checkbox with `role="switch"` (Space toggles it, `checked` / `onChange` as a checkbox), stretched
 * over a control-sized target; the drawn track and thumb follow its state through `peer-*`.
 */
/** ticket 1164: one variant, one size (the track is `size.switch-h` high inside a `size.control-sm` target). */
export const SWITCH_VARIANTS = ['switch'] as const;
export const SWITCH_SIZE_TOKENS = { sm: 'control-sm' } as const;
export function Switch({ className, disabled, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role'>) {
  return (
    <label data-switch data-kit="switch" data-variant="switch" data-size="sm" className={cn('relative inline-flex h-control-sm w-switch-w shrink-0 items-center rounded-full group/sw', disabled ? 'cursor-default' : 'cursor-pointer', className)}>
      <input type="checkbox" role="switch" disabled={disabled} className="peer absolute inset-0 m-0 size-full cursor-[inherit] appearance-none opacity-0" {...props} />
      {/* ticket 1181 (1b-14): rest, hover, pressed are three different fills, OFF and ON. Hover and press come from the whole `group/sw` (the control, or the settings row around it). */}
      <span aria-hidden className={cn('pointer-events-none block h-switch-h w-switch-w rounded-full border border-field-border bg-input transition-quick',
        'peer-enabled:group-hover/sw:border-foreground/40 peer-enabled:group-hover/sw:bg-[image:linear-gradient(var(--idx-overlay-hover),var(--idx-overlay-hover))] peer-enabled:group-active/sw:bg-[image:linear-gradient(var(--idx-overlay-pressed),var(--idx-overlay-pressed))]',
        'peer-checked:border-primary peer-checked:bg-primary peer-checked:bg-none',
        'peer-checked:peer-enabled:group-hover/sw:border-primary-hover peer-checked:peer-enabled:group-hover/sw:bg-primary-hover peer-checked:peer-enabled:group-hover/sw:bg-none peer-checked:peer-enabled:group-active/sw:border-primary-pressed peer-checked:peer-enabled:group-active/sw:bg-primary-pressed peer-checked:peer-enabled:group-active/sw:bg-none',
        'peer-focus-visible:outline-(length:--idx-size-focus-ring) peer-focus-visible:outline-focus peer-focus-visible:outline-offset-(length:--idx-size-focus-offset) peer-disabled:opacity-(--idx-effect-disabled-opacity)')} />
      {/* The thumb: 2 px in from the track's edge, off at the left, on at the right. */}
      <span aria-hidden className={cn('pointer-events-none absolute top-1/2 left-0.5 size-switch-thumb -translate-y-1/2 rounded-full bg-muted-foreground shadow-none transition-quick',
        'peer-checked:translate-x-[calc(var(--idx-size-switch-w)-var(--idx-size-switch-thumb)-var(--spacing))] peer-checked:bg-primary-foreground peer-disabled:opacity-(--idx-effect-disabled-opacity)')} />
    </label>
  );
}
