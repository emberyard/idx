import { createContext, type InputHTMLAttributes, type ReactNode, useContext, useId } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1164 (wave 3, lane K6): the one radio, the sibling of `Check` and `Switch`. 16 px drawn disc inside a `size.control-xs` click target; a visible field edge;
 * `primary` fill with an `primary-foreground` dot when chosen; hover, pressed and disabled are three different fills (no gradient, no glow); the shared 2 px focus ring,
 * keyboard only. The input stays a REAL radio, so everything about how a choice works is the browser's own: Tab reaches the chosen one (or the first when none is chosen),
 * the arrow keys move AND choose (wrapping, skipping disabled ones), Space chooses, a label click chooses, a screen reader says "radio, 2 of 3, selected".
 * `RadioGroup` names the set (`role="radiogroup"`, a required `label`) and gives every `Radio` inside it the same `name`, so the arrows work without the caller
 * inventing one. A `Radio` outside a group still works when the caller passes `name`.
 */
export const RADIO_VARIANTS = ['radio'] as const;
export const RADIO_SIZE_TOKENS = { xs: 'control-xs' } as const;
export const RADIO_GROUP_VARIANTS = ['vertical', 'horizontal'] as const;

const GroupName = createContext<string | undefined>(undefined);

export function Radio({ className, disabled, name, children, ...props }: Omit<InputHTMLAttributes<HTMLInputElement>, 'type'> & { children?: ReactNode }) {
  const groupName = useContext(GroupName);
  return (
    <label data-radio data-kit="radio" data-variant="radio" data-size="xs" className={cn(
      children
        ? 'group/radio flex w-full min-w-0 items-start gap-2 rounded-lg px-3 py-2 text-left has-checked:bg-overlay-selected focus-ring-within'
        : 'group/radio relative grid size-control-xs shrink-0 place-items-center rounded-full focus-ring-within',
      disabled ? 'cursor-default opacity-(--idx-effect-disabled-opacity)' : 'cursor-pointer', className)}>
      <input type="radio" name={name ?? groupName} className={cn('peer cursor-[inherit] appearance-none opacity-0', children ? 'sr-only' : 'absolute inset-0 m-0 size-full')} disabled={disabled} {...props} aria-checked={typeof props.checked === 'boolean' ? props.checked : undefined} />
      <span aria-hidden className={cn('pointer-events-none grid size-icon shrink-0 place-items-center rounded-full border border-field-border bg-transparent transition-quick [&>span]:opacity-0',
        'peer-enabled:group-hover/radio:border-foreground/40 peer-enabled:group-hover/radio:bg-overlay-hover peer-enabled:group-active/radio:bg-overlay-pressed',
        'peer-checked:border-primary peer-checked:bg-primary peer-checked:[&>span]:opacity-100',
        'peer-checked:peer-enabled:group-hover/radio:border-primary-hover peer-checked:peer-enabled:group-hover/radio:bg-primary-hover peer-checked:peer-enabled:group-active/radio:border-primary-pressed peer-checked:peer-enabled:group-active/radio:bg-primary-pressed')}>
        <span className="size-1.5 rounded-full bg-primary-foreground transition-quick" />
      </span>
      {children ? <span className="min-w-0 flex-1">{children}</span> : null}
    </label>
  );
}

export interface RadioGroupProps {
  /** The name of the set, read by a screen reader before the first option ("Account, radio group"). */
  label: string;
  orientation?: (typeof RADIO_GROUP_VARIANTS)[number];
  className?: string | undefined;
  children: ReactNode;
}
export function RadioGroup({ label, orientation = 'vertical', className, children }: RadioGroupProps) {
  const name = useId();
  return (
    <GroupName.Provider value={name}>
      <div role="radiogroup" aria-label={label} data-kit="radio-group" data-variant={orientation} className={cn('flex min-w-0 gap-1', orientation === 'vertical' ? 'flex-col' : 'flex-row flex-wrap items-center gap-x-4', className)}>{children}</div>
    </GroupName.Provider>
  );
}
