import { type ComponentProps, type MouseEvent, type ReactNode, useId } from 'react';
import { cn } from '../lib/cn';
import { Button, Tooltip } from '../ui';

type Props = ComponentProps<'button'> & { descId: string; toolbar: boolean };

/** Receives the tooltip's `aria-describedby` (set only while it is open) and keeps the permanent reason beside it. */
function Described({ descId, toolbar, 'aria-describedby': tip, className, ...rest }: Props) {
  const described = [descId, tip].filter(Boolean).join(' ');
  return toolbar
    ? <Button {...rest} variant="ghost" size="sm" look="text" aria-describedby={described} className={cn('hover:bg-transparent', className)} />
    : <button {...rest} aria-describedby={described} className={className} />;
}

/**
 * ticket 473 (decision D2): the one look and behaviour of a control its CLI cannot offer. It keeps its place, is dimmed,
 * stays focusable (`aria-disabled`, not `disabled`), shows `reason` on hover and focus and carries it as its accessible
 * description. Pressing it does nothing. `toolbar` is the composer chip look; otherwise `className` styles it (header chips).
 */
export function DimmedChip({ label, reason, children, toolbar = false, className, ...rest }: {
  /** Accessible name, e.g. "Thinking effort: Not available"; the reason is its accessible description and its tooltip. */
  label: string;
  reason: string;
  /** Icon and visible text (a compact toolbar shows the icon only). */
  children: ReactNode;
  toolbar?: boolean;
  className?: string | undefined;
} & Omit<ComponentProps<'button'>, 'className' | 'children' | 'aria-label' | 'onClick'>) {
  const descId = useId();
  const dim = 'cursor-default text-muted-foreground [&_svg]:text-muted-foreground';
  const toolbarLook = 'min-h-control-sm shrink-1000000! gap-1 px-2 text-muted-foreground min-w-(--picker-min)';
  return (
    <>
      <Tooltip label={reason} {...(toolbar ? {} : { className: 'min-w-0' })}>
        <Described {...rest} descId={descId} toolbar={toolbar} type="button" aria-label={label} aria-disabled="true" data-dimmed="" data-reason={reason}
          onClick={(e: MouseEvent) => e.preventDefault()} className={cn(toolbar && toolbarLook, dim, className)}>
          {children}
        </Described>
      </Tooltip>
      <span id={descId} hidden>{reason}</span>
    </>
  );
}
