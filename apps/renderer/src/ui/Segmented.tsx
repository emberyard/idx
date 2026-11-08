import { type KeyboardEvent, useRef } from 'react';
import { cn } from '../lib/cn';

/** `disabled`: cannot be picked right now; `hint` then says why (tooltip). */
export interface SegmentedOption<V extends string> { value: V; label: string; hint?: string; disabled?: boolean }
export interface SegmentedProps<V extends string> {
  label: string;
  options: readonly SegmentedOption<V>[];
  /** `null` = nothing picked yet (e.g. a preset not applied). */
  value: V | null;
  onValueChange: (v: V) => void;
  size?: 'xs' | 'sm';
  className?: string;
}

/**
 * ticket 82: one choice out of a few, as a segmented control (radiogroup). Replaces plain browser radios, which were
 * faint in dark and made the picked option look less prominent than the rest. The picked segment is a raised
 * surface with full-strength text; the others are muted. ←/→ move the choice (roving focus).
 */
export function Segmented<V extends string>({ label, options, value, onValueChange, size = 'xs', className }: SegmentedProps<V>) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKeyDown = (e: KeyboardEvent) => {
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d) return;
    e.preventDefault();
    const i = options.findIndex((o) => o.value === value);
    const next = options[(i + d + options.length) % options.length];
    if (!next || next.disabled) return;
    onValueChange(next.value);
    refs.current[next.value]?.focus();
  };
  const tabStop = options.some((o) => o.value === value) ? value : options[0]?.value;
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown}
      className={cn('inline-flex min-w-0 max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-md border border-border bg-input/40 p-0.5', className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} ref={(el) => { refs.current[o.value] = el; }} type="button" role="radio" aria-checked={on}
            tabIndex={o.value === tabStop ? 0 : -1} title={o.hint} aria-disabled={o.disabled || undefined} onClick={() => { if (!o.disabled) onValueChange(o.value); }}
            className={cn('rounded-sm px-2 whitespace-nowrap transition-quick focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring',
              className?.includes('w-full') && 'min-w-0 flex-1',
              size === 'xs' ? 'h-control-xs text-xs' : 'h-control-sm text-sm',
              on ? 'bg-primary font-medium text-primary-foreground shadow-none' : o.disabled ? 'cursor-not-allowed text-muted-foreground opacity-(--idx-effect-disabled-opacity)' : 'text-muted-foreground hover:bg-hover hover:text-foreground')}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
