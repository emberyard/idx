import { ChevronDown, X } from 'lucide-react';
import type { ReactNode } from 'react';
import { cn } from '../lib/cn';

/**
 * ticket 1164 (wave 3 kit): the one chip. `filter` toggles (`aria-pressed`), `value` is a picker trigger (`aria-haspopup`, a chevron), `removable` carries an x button
 * named `Remove <name>`, `status` and `risk` are read-only marks that take their tone from the shared widgets (`WIDGETS.statusChip` / `riskChip` in @idx/tokens): a
 * glyph and a word, never a colour alone. Heights: `sm` 20 (the chip), `md` 28. Round (radius full), muted ink, the shared state fills, the shared focus ring.
 */
export const CHIP_VARIANTS = ['filter', 'value', 'removable', 'status', 'risk'] as const;
export type ChipVariant = (typeof CHIP_VARIANTS)[number];
export const CHIP_SIZE_TOKENS = { sm: 'chip', md: 'control-sm' } as const;
const heights = { sm: 'min-h-chip', md: 'min-h-control-sm' } as const;
/** `quiet` is ink; `attn` waits on you; `danger` stopped; `ok` done (the meaning map). Status and risk chips pick one. */
export type ChipTone = 'quiet' | 'neutral' | 'attn' | 'danger' | 'ok';
const tones: Record<ChipTone, string> = {
  quiet: 'bg-overlay-hover text-muted-foreground',
  neutral: 'bg-overlay-hover text-muted-foreground',
  attn: 'bg-attn-surface text-attn-text',
  danger: 'bg-danger-surface text-danger-text',
  ok: 'bg-ok-surface text-ok-text',
};
const base = 'inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 type-caption [&_svg]:size-icon-sm [&_svg]:shrink-0';
const interactive = 'border border-field-border text-muted-foreground transition-quick focus-ring hover:bg-overlay-hover hover:text-foreground active:bg-overlay-pressed disabled:pointer-events-none disabled:opacity-(--idx-effect-disabled-opacity) aria-pressed:border-transparent aria-pressed:bg-overlay-selected aria-pressed:text-foreground-strong';

export interface ChipProps {
  variant?: ChipVariant;
  size?: keyof typeof heights;
  /** The text. Required: a chip is a word. */
  label: string;
  icon?: ReactNode;
  selected?: boolean;
  disabled?: boolean;
  onClick?: () => void;
  /** `removable`: called by the x button. */
  onRemove?: () => void;
  /** `removable`: the x button's accessible name (default `Remove <label>`). */
  removeLabel?: string;
  /** `status` and `risk`: the meaning tone. */
  tone?: ChipTone;
  /** `value`: the popup this chip opens. */
  haspopup?: 'listbox' | 'menu' | 'dialog';
  expanded?: boolean;
  className?: string;
  testId?: string;
  /** The accessible name when it must differ from the visible text ("All browser tabs" for "All tabs 5"). */
  ariaLabel?: string | undefined;
}
/** ticket 1164 (K6): contract props (`KIT.Chip.props`), typed against `ChipProps`. */
export const CHIP_PROPS = ['ariaLabel', 'removeLabel'] as const satisfies readonly (keyof ChipProps)[];
export function Chip({ variant = 'filter', size = 'md', label, icon, selected = false, disabled = false, onClick, onRemove, removeLabel, tone = 'quiet', haspopup = 'listbox', expanded, className, testId, ariaLabel }: ChipProps) {
  const data = { 'data-kit': 'chip', 'data-variant': variant, 'data-size': size, 'data-testid': testId } as const;
  if (variant === 'status' || variant === 'risk') {
    return <span {...data} data-tone={tone} className={cn(base, heights[size], tones[tone], className)}>{icon}{label}</span>;
  }
  if (variant === 'removable') {
    return (
      <span {...data} className={cn(base, heights[size], 'border border-field-border pr-1.5 text-muted-foreground', disabled && 'opacity-(--idx-effect-disabled-opacity)', className)}>
        {icon}{label}
        {/* A 20 high round button inside the chip, ringed inside so the focus ring never clips against the chip's edge. */}
        <button type="button" aria-label={removeLabel ?? `Remove ${label}`} disabled={disabled} onClick={onRemove} data-chip-remove
          className="-mr-1 grid size-5 shrink-0 place-items-center rounded-full text-muted-foreground transition-quick focus-ring-inset hover:bg-overlay-hover hover:text-foreground active:bg-overlay-pressed disabled:pointer-events-none"><X aria-hidden /></button>
      </span>
    );
  }
  return (
    <button
      type="button" {...data} disabled={disabled} onClick={onClick} aria-label={ariaLabel}
      aria-pressed={variant === 'filter' ? selected : undefined}
      aria-haspopup={variant === 'value' ? haspopup : undefined}
      aria-expanded={variant === 'value' ? (expanded ?? false) : undefined}
      className={cn(base, heights[size], interactive, className)}
    >
      {icon}{label}
      {variant === 'value' ? <ChevronDown aria-hidden /> : null}
    </button>
  );
}
