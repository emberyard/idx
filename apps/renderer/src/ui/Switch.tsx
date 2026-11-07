import type { InputHTMLAttributes } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 638 (panels audit F10): the one On/Off control for every boolean setting, native-style (track + thumb), always at the row's end,
 * with the label on the left. Replaces the segmented On | Off / Off | On pairs (two orders, so reading by position landed on the wrong value)
 * and the bare checkboxes. It is a real checkbox with `role="switch"` (Space toggles it, `checked` / `onChange` as a checkbox), stretched
 * over a control-sized target; the drawn track and thumb follow its state through `peer-*`.
 */
export function Switch({ className, disabled, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'role'>) {
  return (
    <label data-switch className={cn('relative inline-flex h-control-xs w-switch-w shrink-0 items-center', disabled ? 'cursor-default' : 'cursor-pointer', className)}>
      <input type="checkbox" role="switch" disabled={disabled} className="peer absolute inset-0 m-0 size-full cursor-[inherit] appearance-none opacity-0" {...props} />
      <span aria-hidden className={cn('pointer-events-none block h-switch-h w-switch-w rounded-full border border-field-border bg-input transition-quick',
        'peer-checked:border-primary peer-checked:bg-primary peer-disabled:border-border peer-disabled:bg-muted',
        'peer-focus-visible:ring-2 peer-focus-visible:ring-ring peer-focus-visible:ring-offset-1 peer-focus-visible:ring-offset-background')} />
      {/* The thumb: 2 px in from the track's edge, off at the left, on at the right. */}
      <span aria-hidden className={cn('pointer-events-none absolute top-1/2 left-0.5 size-switch-thumb -translate-y-1/2 rounded-full bg-muted-foreground shadow-none transition-quick',
        'peer-checked:translate-x-[calc(var(--idx-size-switch-w)-var(--idx-size-switch-thumb)-var(--spacing))] peer-checked:bg-primary-foreground')} />
    </label>
  );
}
