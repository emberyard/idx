import { type KeyboardEvent, useRef } from 'react';
import { cn } from '../lib/cn';

/** `disabled`: cannot be picked right now; `hint` then says why (tooltip). */
export interface SegmentedOption<V extends string> { value: V; label: string; hint?: string; disabled?: boolean;
  /** ticket 1183: when picked, an outline only (no fill): the "nothing" choice (Off) must not look like the "something" one (On). */
  quiet?: boolean }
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
 * faint in dark and made the picked option look less prominent than the rest. ticket 1175 (polish X13 / X14): the picked segment is the
 * `overlay-selected` fill (11%, the one selected look everywhere) with strong text, never a near-white pill; the default size is `sm` (28),
 * the height of the controls beside it in a settings row. ←/→ move the choice (roving focus).
 */
/** ticket 1164: text segments; sizes `sm` 28 and `xs` 24 are the control tokens. */
export const SEGMENTED_VARIANTS = ['text'] as const;
export const SEGMENTED_SIZE_TOKENS = { sm: 'control-sm', xs: 'control-xs' } as const;
export function Segmented<V extends string>({ label, options, value, onValueChange, size = 'sm', className }: SegmentedProps<V>) {
  const refs = useRef<Record<string, HTMLButtonElement | null>>({});
  const onKeyDown = (e: KeyboardEvent) => {
    const home = e.key === 'Home';
    const end = e.key === 'End';
    const d = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0;
    if (!d && !home && !end) return;
    e.preventDefault();
    const enabled = options.filter((o) => !o.disabled);
    if (enabled.length === 0) return;
    const next = home ? enabled[0] : end ? enabled[enabled.length - 1] : (() => {
      const i = enabled.findIndex((o) => o.value === value);
      const start = i < 0 ? (d > 0 ? -1 : 0) : i;
      return enabled[(start + d + enabled.length) % enabled.length];
    })();
    if (!next || next.value === value) return;
    onValueChange(next.value);
    refs.current[next.value]?.focus();
  };
  const enabled = options.filter((o) => !o.disabled);
  const tabStop = enabled.some((o) => o.value === value) ? value : enabled[0]?.value;
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} data-kit="segmented" data-variant="text" data-size={size}
      className={cn('inline-flex min-w-0 max-w-full flex-nowrap items-center gap-0.5 overflow-x-auto rounded-md border border-border bg-input/40 p-0.5', className)}>
      {options.map((o) => {
        const on = o.value === value;
        return (
          <button key={o.value} ref={(el) => { refs.current[o.value] = el; }} type="button" role="radio" aria-checked={on}
            tabIndex={o.disabled ? -1 : o.value === tabStop ? 0 : -1} title={o.hint} aria-disabled={o.disabled || undefined} onClick={() => { if (!o.disabled) onValueChange(o.value); }}
            className={cn('rounded-sm px-2 font-medium whitespace-nowrap transition-quick focus-ring-inset',
              className?.includes('w-full') && 'min-w-0 flex-1',
              size === 'xs' ? 'h-control-xs text-xs' : 'h-control-sm text-sm',
              on ? (o.quiet ? 'bg-transparent text-foreground-strong shadow-[inset_0_0_0_1px_var(--idx-border)]' : 'bg-overlay-selected text-foreground-strong shadow-[inset_0_0_0_1px_var(--idx-border)]') : o.disabled ? 'cursor-not-allowed text-muted-foreground opacity-(--idx-effect-disabled-opacity)' : 'text-muted-foreground hover:bg-overlay-hover hover:text-foreground active:bg-overlay-pressed')}>
            {o.label}
          </button>
        );
      })}
    </div>
  );
}
