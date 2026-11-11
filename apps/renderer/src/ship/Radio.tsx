import type { InputHTMLAttributes } from 'react';
import { cn } from '../lib/cn';

/**
 * a drawn radio, the sibling of `ui/Check` (16 px, a visible field edge, `primary` fill with a dot when chosen, the shared focus ring, keyboard only).
 * The input stays a real radio (arrow keys move, a label click chooses), so nothing about how the choice works changes; only the browser's blue disc is gone.
 */
export function Radio({ className, disabled, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <label data-radio className={cn('group/radio relative grid size-control-xs shrink-0 place-items-center rounded-full focus-ring-within', disabled ? 'cursor-default opacity-(--idx-effect-disabled-opacity)' : 'cursor-pointer', className)}>
      <input type="radio" className="peer absolute inset-0 m-0 size-full cursor-[inherit] appearance-none opacity-0" disabled={disabled} {...props} />
      <span aria-hidden className="pointer-events-none grid size-icon place-items-center rounded-full border border-field-border bg-transparent transition-quick group-hover/radio:border-foreground/40 peer-checked:border-primary peer-checked:bg-primary peer-checked:group-hover/radio:border-primary [&>span]:opacity-0 peer-checked:[&>span]:opacity-100">
        <span className="size-1.5 rounded-full bg-primary-foreground transition-quick" />
      </span>
    </label>
  );
}
