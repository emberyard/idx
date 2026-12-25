import { Check, type LucideIcon } from 'lucide-react';
import { type KeyboardEvent, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { Select } from './Select';
import { Tooltip } from './Tooltip';
import { Truncate } from './Truncate';

/** `disabled`: cannot be picked right now; `hint` then says why (tooltip). */
export interface SegmentedOption<V extends string> { value: V; label: string; hint?: string; disabled?: boolean;
  /** ticket 1183: when picked, an outline only (no fill): the "nothing" choice (Off) must not look like the "something" one (On). */
  quiet?: boolean;
  /** A small count after the label, the same look as a tab badge (one count style per page). */
  badge?: number;
  /** The shortcut shown in the hint's tooltip. */
  keys?: string;
  /** Drawn alone when the control is `iconOnly`; the label stays its name. */
  icon?: LucideIcon;
  /** ticket 1570: a stable hook for a test or a live check (`data-testid` on the segment). */
  testId?: string }
export interface SegmentedProps<V extends string> {
  label: string;
  options: readonly SegmentedOption<V>[];
  /** `null` = nothing picked yet (e.g. a preset not applied). */
  value: V | null;
  onValueChange: (v: V) => void;
  size?: 'xs' | 'sm';
  /** ticket 2029: `well` = a sunk track with no border on the picked segment (the chat header's Chat | Terminal). */
  look?: 'boxed' | 'well';
  /** Each option's `icon` in place of its word (a narrow header). */
  iconOnly?: boolean;
  className?: string;
  /** ticket 1858: which side a segment's hint opens on (default above; a banner's row sits under its title, so it opens below). */
  tipSide?: 'top' | 'bottom';
  /** A check mark on the picked segment (Trust level asks for it). */
  checkPicked?: boolean;
}

/**
 * ticket 82: one choice out of a few, as a segmented control (radiogroup). Replaces plain browser radios, which were
 * faint in dark and made the picked option look less prominent than the rest. ticket 1175 (polish X13 / X14): the picked segment is the
 * `overlay-selected` fill (11%, the one selected look everywhere) with strong text, never a near-white pill; the default size is `sm` (28),
 * the height of the controls beside it in a settings row. ←/→ move the choice (roving focus). ticket 1345: when its labels cannot all show whole
 * (a narrow pane), it becomes a kit Select with the same choices: never segments squeezed to a few letters, never scrolled out of sight behind a
 * hidden scrollbar. Its natural width is read from an invisible copy of the labels; when its box grows again it tries the segments once more.
 */
/** ticket 1164: text segments; sizes `sm` 28 and `xs` 24 are the control tokens. */
export const SEGMENTED_VARIANTS = ['text'] as const;
export const SEGMENTED_SIZE_TOKENS = { sm: 'control-sm', xs: 'control-xs' } as const;
export function Segmented<V extends string>({ label, options, value, onValueChange, size = 'sm', look = 'boxed', className, tipSide, checkPicked = false, iconOnly = false }: SegmentedProps<V>) {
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
  const tabStop = options.some((o) => o.value === value && !o.disabled) ? value : options.find((o) => !o.disabled)?.value;
  const root = useRef<HTMLDivElement>(null);
  const natural = useRef<HTMLSpanElement>(null);
  const [menu, setMenu] = useState(false);
  const labels = options.map((o) => `${o.label}${o.badge ?? ''}`).join('|');
  // The parent's width when the segments last did not fit: as a menu, only a parent wider than that tries the segments again (no flip-flop).
  const roomAtMenu = useRef(0);
  useLayoutEffect(() => {
    const box = root.current; const need = natural.current; const parent = box?.parentElement;
    if (!box || !need || !parent) return undefined;
    // As segments, `box` is shrunk to the room it has; `need` is the labels at their whole width.
    const fit = () => {
      if (!menu) { if (box.clientWidth > 0 && need.scrollWidth > box.clientWidth + 1) { roomAtMenu.current = parent.clientWidth; setMenu(true); } return; }
      if (parent.clientWidth > roomAtMenu.current + 1) setMenu(false);
    };
    if (!menu) fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    ro?.observe(parent);
    return () => ro?.disconnect();
  }, [labels, menu, iconOnly]);
  const measure = (
    <span ref={natural} aria-hidden data-segmented-natural className={cn('pointer-events-none invisible absolute left-0 top-0 flex h-0 w-max overflow-hidden font-medium whitespace-nowrap', look !== 'well' && 'gap-0.5', look === 'well' ? 'p-px type-meta' : cn('p-0.5', size === 'xs' ? 'text-xs' : 'text-sm'))}>
      {options.map((o) => <span key={o.value} className={cn('px-2', look !== 'well' && 'border border-transparent')}>{iconOnly && o.icon ? <o.icon className="size-icon-sm" /> : o.label}{o.badge ? <span className="ml-1 px-1 text-xs">{o.badge}</span> : null}{checkPicked ? <span className="ml-1 inline-block size-icon-sm" /> : null}</span>)}
    </span>
  );
  if (menu) {
    return (
      <div ref={root} data-kit="segmented" data-variant="menu" data-size={size} className={cn('relative min-w-0 max-w-full', className)}>
        {measure}
        <Select label={label} size="sm" value={value} onValueChange={(v) => onValueChange(v as V)} emptyText={label}
          options={options.map((o) => ({ id: o.value, label: o.badge ? `${o.label} (${o.badge})` : o.label, ...(o.disabled ? { disabled: true, description: o.hint ?? '' } : {}) }))} />
      </div>
    );
  }
  return (
    <div ref={root} role="radiogroup" aria-label={label} onKeyDown={onKeyDown} data-kit="segmented" data-variant="text" data-size={size} data-look={look}
      className={cn('relative inline-flex min-w-0 max-w-full flex-nowrap items-center overflow-hidden rounded-md', look !== 'well' && 'gap-0.5', look === 'well' ? 'border border-separator bg-sidebar p-px' : 'border border-border bg-input/40 p-0.5', className)}>
      {measure}
      {options.map((o) => {
        const on = o.value === value;
        return (
          <Tooltip key={o.value} bare describe={false} label={o.hint ?? ''} {...(o.keys ? { keys: o.keys } : {})} {...(tipSide ? { side: tipSide } : {})}>
          <button ref={(el) => { refs.current[o.value] = el; }} type="button" role="radio" aria-checked={on} {...(o.testId ? { 'data-testid': o.testId } : {})}
            tabIndex={o.disabled ? -1 : o.value === tabStop ? 0 : -1} aria-description={o.hint} aria-label={o.badge ? `${o.label}, ${o.badge}` : undefined} aria-disabled={o.disabled || undefined} onClick={() => { if (!o.disabled) onValueChange(o.value); }}
            className={cn('inline-flex min-w-0 items-center rounded-sm px-2 font-medium whitespace-nowrap transition-quick focus-ring-inset', look !== 'well' && 'border border-transparent',
              className?.includes('w-full') && 'flex-1 justify-center',
              look === 'well' ? cn('min-w-control-sm justify-center type-meta', iconOnly ? 'py-1.5' : 'py-1') : size === 'xs' ? 'min-h-control-xs text-xs' : 'min-h-control-sm text-sm',
              on ? (o.quiet ? 'border-muted-foreground bg-transparent text-foreground-strong' : look === 'well' ? 'bg-overlay-selected text-foreground-strong' : 'border-muted-foreground bg-overlay-selected text-foreground-strong') : o.disabled ? 'cursor-not-allowed text-muted-foreground opacity-(--idx-effect-disabled-opacity)' : 'text-muted-foreground hover:bg-overlay-hover hover:text-foreground active:bg-overlay-pressed')}>
            {o.badge ? <span className="inline-flex min-w-0 items-center gap-1"><Truncate text={o.label} /><span data-segment-badge className="shrink-0 rounded-sm bg-hover px-1 text-xs tabular-nums text-foreground">{o.badge}</span></span> : iconOnly && o.icon ? <><o.icon aria-hidden className="size-icon-sm shrink-0" /><span className="sr-only">{o.label}</span></> : <Truncate text={o.label} />}
            {on && checkPicked ? <Check aria-hidden data-segment-check className="ml-1 size-icon-sm shrink-0" /> : null}
          </button>
          </Tooltip>
        );
      })}
    </div>
  );
}
