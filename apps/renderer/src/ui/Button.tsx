import type { ComponentProps } from 'react';
import { cn } from '../lib/cn';
import { Loader } from './Loader';
import { useContext } from 'react';
import { Tooltip, TipScope } from './Tooltip';

/** ticket 1164 (wave 3): the variants of the contract (`KIT.Button`). */
export type ButtonVariantName = 'primary' | 'secondary' | 'ghost' | 'quiet' | 'danger';
/** @deprecated Old names kept for one release, same look as their target: `outline` = `secondary`, `ghost-muted` = `quiet`, `destructive` = `danger`. */
export type ButtonVariantAlias = 'outline' | 'ghost-muted' | 'destructive';
export type ButtonVariant = ButtonVariantName | ButtonVariantAlias;
export type ButtonSize = 'md' | 'sm' | 'xs';
/** @deprecated alias -> canonical variant. The guard (`deprecated-variant`) counts the uses still on an old name. */
export const BUTTON_ALIASES: Readonly<Record<ButtonVariantAlias, ButtonVariantName>> = { outline: 'secondary', 'ghost-muted': 'quiet', destructive: 'danger' };
const canonical = (v: ButtonVariant): ButtonVariantName => (v in BUTTON_ALIASES ? BUTTON_ALIASES[v as ButtonVariantAlias] : (v as ButtonVariantName));

/**
 * ticket 1175 (polish P0, POLISH-SPEC R7 / R12): ONE state system for every button.
 *   rest      the variant's own fill
 *   hover     `overlay-hover`   (primary: `primary-hover`)
 *   pressed   `overlay-pressed` (primary: `primary-pressed`), never an opacity change
 *   focus     the shared 2 px `focus` ring, 2 px outside (`focus-ring`), keyboard only
 *   selected  `aria-pressed="true"`: `overlay-selected` + the primary ink
 *   disabled  content at the disabled opacity, no hover, no pointer; a disabled primary is NOT primary-coloured (a quiet `overlay-hover` fill)
 *   hint      a Kbd inside a button is 16 tall (`kbd-sm`, 12/16 tabular); 20 is for everywhere else
 *   loading   `loading`: a 12 px Loader in place of the leading icon, width unchanged
 * Hover and pressed never change size, weight, border width or padding.
 */
const base =
  'inline-flex shrink-0 select-none items-center justify-center gap-1.5 whitespace-nowrap font-medium transition-quick focus-ring ' +
  'disabled:pointer-events-none disabled:opacity-(--idx-effect-disabled-opacity) ' +
  'aria-pressed:bg-overlay-selected aria-pressed:text-foreground ' +
  '[&_svg]:size-icon [&_svg]:shrink-0 [&_kbd]:h-kbd-sm [&_kbd]:min-w-kbd-sm [&_kbd]:text-caption [&_kbd]:tabular-nums';
const variants: Record<ButtonVariantName, string> = {
  // Secondary: the faint fill (white 7% in the dark look) with the primary ink, no border.
  secondary: 'bg-overlay-hover text-foreground hover:bg-overlay-pressed active:bg-overlay-selected [&_svg]:text-muted-foreground disabled:text-muted-foreground',
  ghost: 'text-foreground hover:bg-overlay-hover active:bg-overlay-pressed [&_svg]:text-muted-foreground',
  // The quiet toolbar look the owner approved in polish P1 (the old `ghost-muted`, 274 uses): muted ink, foreground on hover.
  quiet: 'text-muted-foreground hover:bg-overlay-hover hover:text-foreground active:bg-overlay-pressed',
  // Destructive: red text on the faint fill. A filled red button exists only as the last action of a confirm dialog (`solid`).
  danger: 'bg-overlay-hover text-danger-text hover:bg-overlay-pressed active:bg-overlay-selected disabled:text-muted-foreground',
  // ONE button system. Primary = the warm ink fill with the dark label (weight 500, no border); hover 92% opacity, pressed 84%.
  // A disabled primary is the faint 13% fill with the secondary ink, never the ink at low opacity. Blue is not a button fill anywhere.
  primary: 'bg-primary text-primary-foreground shadow-none hover:bg-primary/92 active:bg-primary/84 aria-pressed:bg-primary aria-pressed:text-primary-foreground disabled:bg-overlay-selected disabled:text-muted-foreground disabled:opacity-100 [&_kbd]:bg-transparent [&_kbd]:text-primary-foreground/65',
};
const DANGER_SOLID = 'bg-danger-solid text-on-danger hover:bg-danger-solid/85 active:bg-danger-solid/70 disabled:bg-overlay-selected disabled:text-muted-foreground';
/** Two sizes are drawn: 32 and 28. `xs` is the old name of `sm` (ticket 1938). */
const SM = 'min-h-control-sm rounded-md px-2 text-sm';
const sizes: Record<ButtonSize, string> = {
  // min-height, not a fixed height: at 100% the label fits the token; with larger text the control grows instead of clipping.
  md: 'min-h-control rounded-md px-3 text-sm',
  sm: SM,
  xs: SM,
};
const iconSizes: Record<ButtonSize, string> = { md: 'size-control', sm: 'size-control-sm', xs: 'size-control-xs' };
/** The token behind each size's height (`size.control` 32, `-sm` 28, `-xs` 24); the contract manifest reads the px from here. */
export const BUTTON_SIZE_TOKENS = { md: 'control', sm: 'control-sm', xs: 'control-xs' } as const satisfies Record<ButtonSize, string>;
export const BUTTON_VARIANTS: readonly ButtonVariantName[] = ['primary', 'secondary', 'ghost', 'quiet', 'danger'];
export const BUTTON_SIZES = Object.keys(sizes) as readonly ButtonSize[];

const LOOKS: Partial<Record<string, string>> = {
  action: 'px-3 text-meta',
  card: 'border border-border bg-card px-3 text-meta',
  // The size's own icon rule would blow the 12 px state mark up to 16.
  row: 'min-w-0 justify-start gap-2 px-px font-normal [&_[role=img]_svg]:size-icon-status!',
  flush: 'min-h-0 min-w-0 justify-start gap-1 px-0 text-meta font-normal text-subtle-foreground',
};

export interface ButtonProps extends ComponentProps<'button'> {
  variant?: ButtonVariant;
  size?: ButtonSize;
  /** Shows a Loader in place of the leading icon and ignores clicks. The width does not change. */
  loading?: boolean;
  /** ticket 1259 (design v3 rule 4): `accent` = a selected toggle that names where you are (the panel in front) shows on the accent surface. */
  selectedTone?: 'neutral' | 'accent';
  /** `danger` only: the filled red of a confirm dialog's final action (the one place red is a fill). */
  solid?: boolean;
  /**
   * ticket 1355: `text` = a button that reads as a line of text, at regular weight (the composer's chips, the transcript's disclosure lines and
   * folds). The one named exception to the button weight (500); its size still comes from `size` (and the transcript's meta scope).
   * ticket 2029: `line` = a fact on the second line of the sheet's header (project, branch): caption type at regular weight, no box, 24 px of hit target from its padding.
   * ticket 1767: `inline` = a compact text action inside a list row (24 px hit target, ticket 1872; small radius and padding, the row's text size): the sidebar's action line. It keeps weight 500 and the quiet variant's colours; its size is the look's own.
   */
  /*
   * ticket 2044: `action` = the small button beside a line of words (Commit, Stop tests, Show, Retry): 13/18, 12 px sides. `card` = the same on the card
   * fill with a hairline (Try now, Load again, Add project). `row` = a whole line of a block that opens something: a 12 px mark, then text, no side padding.
   * `flush` = a line of small text that can be pressed, no box at all.
   */
  look?: 'text' | 'inline' | 'line' | 'action' | 'card' | 'row' | 'flush';
}
export function Button({ variant = 'secondary', size = 'md', loading = false, selectedTone = 'neutral', solid = false, look, className, type = 'button', children, onClick, ...rest }: ButtonProps) {
  const v = canonical(variant);
  return (
    <button type={type} className={cn(base, variants[v], sizes[size], selectedTone === 'accent' && 'aria-pressed:bg-accent-surface aria-pressed:hover:bg-accent-surface', v === 'danger' && solid && DANGER_SOLID, look === 'text' && 'font-normal', look && LOOKS[look], look === 'inline' && 'min-h-control-xs rounded-sm px-1.5 text-xs hover:bg-overlay-pressed', look === 'line' && '[&_svg]:size-icon-status! min-h-0 rounded-sm px-0 py-1 type-caption! font-normal! text-subtle-foreground hover:bg-transparent hover:text-foreground', className)} data-kit="button" data-look={look} data-variant={v} data-size={size} data-loading={loading || undefined} aria-busy={loading || undefined} {...rest}
      onClick={(e) => { if (loading) { e.preventDefault(); return; } onClick?.(e); }}>
      {loading ? <span data-button-loader aria-hidden className="inline-grid size-icon shrink-0 place-items-center"><Loader className="size-icon-status! text-current!" /></span> : null}
      {loading ? <span data-button-label>{children}</span> : children}
    </button>
  );
}

export type IconButtonVariant = 'ghost' | 'quiet' | 'subtle' | 'danger';
/** The filled icon button: a quiet fill at rest that steps up on hover and press. */
const subtle = 'bg-overlay-hover text-foreground hover:bg-overlay-pressed active:bg-overlay-pressed aria-pressed:bg-overlay-selected [&_svg]:text-muted-foreground';
export const ICON_BUTTON_VARIANTS: readonly IconButtonVariant[] = ['ghost', 'quiet', 'subtle', 'danger'];
export interface IconButtonProps extends Omit<ButtonProps, 'aria-label' | 'variant'> {
  label: string;
  /** The four contract variants; the other Button names still pass through so today's call sites keep their look. */
  variant?: IconButtonVariant | ButtonVariant;
  shape?: 'square' | 'round';
  /** Wraps the button in a `Tooltip` with `label` (and `keys`). ticket 1802: ON by default, so every icon button names itself on hover; off inside a Tooltip or a menu row (which already name it), or with `tooltip={false}`. */
  tooltip?: boolean;
  keys?: string;
}
export function IconButton({ label, variant = 'ghost', size = 'md', shape = 'square', tooltip, keys, className, ...rest }: IconButtonProps) {
  const inTip = useContext(TipScope);
  const showTip = tooltip ?? !inTip;
  const isSubtle = variant === 'subtle';
  const button = (
    <Button
      aria-label={label}
      variant={isSubtle ? 'ghost' : variant}
      size={size}
      className={cn('px-0', iconSizes[size], shape === 'round' ? 'rounded-full' : 'rounded-md', isSubtle && subtle, className)}
      {...rest}
      data-kit="icon-button"
      data-shape={shape}
      data-variant={isSubtle ? 'subtle' : canonical(variant)}
    />
  );
  return showTip ? <Tooltip bare describe={false} label={label} {...(keys ? { keys } : {})}>{button}</Tooltip> : button;
}
