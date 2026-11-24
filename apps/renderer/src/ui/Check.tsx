import { Check as CheckMark } from 'lucide-react';
import type { InputHTMLAttributes } from 'react';
import { cn } from '../lib/cn';

/**
 * A checkbox whose click target is a control-sized square (the native box is much smaller): the label around it is the
 * target, so a Settings row's checkbox is as easy to hit as its neighbours (ticket 218: live:display found two too small).
 *
 * ticket 1175 (polish X11): the box is drawn, not the browser's: 16 px, radius xs, a visible field edge, `primary` fill with a 12 px tick when checked,
 * the shared focus ring on the label (keyboard only), content at the disabled opacity. The input stays a real checkbox (Space toggles it).
 */
/** ticket 1164: one variant; the click target is `size.control-xs` (24), the drawn box 16. */
export const CHECK_VARIANTS = ['checkbox'] as const;
export const CHECK_SIZE_TOKENS = { xs: 'control-xs' } as const;
export function Check({ className, disabled, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'>) {
  return (
    <label data-check data-kit="check" data-variant="checkbox" data-size="xs" className={cn('group/check relative grid size-control-xs shrink-0 place-items-center rounded-sm focus-ring-within',
      disabled ? 'cursor-default opacity-(--idx-effect-disabled-opacity)' : 'cursor-pointer', className)}>
      <input type="checkbox" className="peer absolute inset-0 m-0 size-full cursor-[inherit] appearance-none opacity-0" disabled={disabled} {...props} />
      <span aria-hidden className={cn('pointer-events-none grid size-icon place-items-center rounded-sm border border-field-border bg-transparent transition-quick [&>svg]:opacity-0 [&>svg]:transition-quick',
        'peer-enabled:group-hover/check:border-foreground/40 peer-enabled:group-active/check:bg-overlay-pressed peer-checked:border-primary peer-checked:bg-primary peer-checked:peer-enabled:group-active/check:bg-primary-pressed peer-checked:peer-enabled:group-hover/check:border-primary-hover peer-checked:peer-enabled:group-hover/check:bg-primary-hover peer-checked:[&>svg]:opacity-100')}>
        <CheckMark className="size-icon-status text-primary-foreground" />
      </span>
    </label>
  );
}
