import type { InputHTMLAttributes } from 'react';
import { cn } from '../lib/cn';

/**
 * A checkbox whose click target is a control-sized square (the native box is much smaller): the label around it is the
 * target, so a Settings row's checkbox is as easy to hit as its neighbours (ticket 218: live:display found two too small).
 */
export function Check({ className, disabled, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <label className={cn('grid size-control-xs shrink-0 place-items-center', disabled ? 'cursor-default' : 'cursor-pointer', className)}>
      <input type="checkbox" className="accent-primary" disabled={disabled} {...props} />
    </label>
  );
}
