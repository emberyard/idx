import type { AnchorHTMLAttributes, ButtonHTMLAttributes, HTMLAttributes, MouseEvent, ReactNode, Ref } from 'react';
import { cn } from '../lib/cn';
import { type RailTone, railProps } from './attentionVisual';
import { Loader } from './Loader';
import { revealGroup } from './Reveal';
import { Truncate, withoutCutMark } from './Truncate';

/**
 * ticket 1164 (wave 3 kit): the one row. Heights are the polish rule R2: `sm` 28 for a list, `md` 32 for navigation and settings, `lg` 40 when there is a second line.
 * The whole row is ONE control (a `button`, or an `a` when `href` is given) or a plain `div` with nothing clickable in it; trailing actions sit beside that
 * control, never inside it, and appear on hover or focus (ticket 1339: the kit reveal; the title narrows to make room while they show, so they never sit on it). Slots: a 16 px `leading` glyph, the `title` (one line, ellipsis, a tooltip
 * only when it is cut), a quiet `description` line under it, `meta` (tabular, on one right edge per column) and `trailing`.
 * States: rest, hover, pressed, focus (inset: rows sit in clipping lists), selected, disabled, loading (the leading slot becomes a 12 px Loader).
 * A plain function component: no ref forwarding, no context, no timers per row.
 */
export const ROW_VARIANTS = ['list', 'setting', 'selectable', 'nav'] as const;
export type RowVariant = (typeof ROW_VARIANTS)[number];
export const ROW_SIZES = ['sm', 'md', 'lg'] as const;
export type RowSize = (typeof ROW_SIZES)[number];
/** Row height per size, as a token name (`size.control-sm` 28, `size.control` 32) or a spacing step (lg: 10 steps of 4 = 40). */
export const ROW_SIZE_TOKENS = { sm: 'control-sm', md: 'control', lg: 5 * 2 } as const satisfies Record<RowSize, string | number>;
const heights: Record<RowSize, string> = { sm: 'min-h-control-sm', md: 'min-h-control', lg: 'min-h-10' };
/** The height of the first line, for trailing actions that sit over the row's right end. */
const trailingHeights: Record<RowSize, string> = { sm: 'h-control-sm', md: 'h-control', lg: 'h-10' };

/** ticket 1164 (K6): the props beyond variant and size that belong to the contract (`KIT.Row.props`); typed against `RowProps`, so a rename fails the build. */
export const ROW_PROPS = ['rootProps', 'rootRef', 'children', 'titleFull', 'titleData', 'trailingOverlay', 'oneBox', 'editor'] as const satisfies readonly (keyof RowProps)[];
export interface RowProps {
  variant?: RowVariant;
  size?: RowSize;
  title: string;
  /** The uncut title (a chat's full name): the hover text whenever it differs from `title`. */
  titleFull?: string | undefined;
  /** ticket 2027: a title that is never cut wraps to this many lines before it ends in "…"; the row grows, the glyph and meta stay on the first line. */
  titleLines?: 1 | 2 | 3;
  /** ticket 2027: the bar at the row's left edge that says its state. A sidebar chat row draws its own from its mark (styles.css). */
  rail?: RailTone | undefined;
  /** ticket 2030: words that run on after the title, inside its lines. */
  titleEnd?: ReactNode;
  /** `data-*` hooks for the title element (a test or a script reads them there). */
  titleData?: Record<`data-${string}`, string | undefined>;
  description?: string;
  /** A long hint wraps to this many lines instead of cutting at one (menu rows; the row grows, its minimum height stays). */
  descriptionLines?: 1 | 2;
  leading?: ReactNode;
  meta?: ReactNode;
  trailing?: ReactNode;
  /** Trailing actions show only on hover or keyboard focus of the row. */
  trailingOnHover?: boolean;
  /** ticket 1757: the trailing actions sit over the row's right end (they reserve no column), so the title keeps its room. */
  trailingOverlay?: boolean;
  /** ticket 1767: `children` belong to the row: the row's outer box carries the one hover and selected fill and the one keyboard ring (the control no longer paints its own), and a click on the children's empty space is the row's own click (`onClick`). */
  oneBox?: boolean;
  selected?: boolean;
  /** ticket 1259: the selected row paints the accent tint (the accent-surface role). Only the sidebar's open chat / project / place uses it. */
  accent?: boolean;
  disabled?: boolean;
  loading?: boolean;
  href?: string;
  onClick?: (e: MouseEvent<HTMLElement>) => void;
  className?: string | undefined;
  /** Extra attributes for the row's control (a `data-testid`, an `aria-label`, a drag handler, the nested-row indent). */
  controlProps?: Omit<ButtonHTMLAttributes<HTMLButtonElement> & AnchorHTMLAttributes<HTMLAnchorElement>, 'className'> & { className?: string } & Record<`data-${string}`, string | undefined>;
  /** Set by `Tooltip` when this row is the trigger, so the open tooltip describes the control. */
  'aria-describedby'?: string | undefined;
  testId?: string;
  /** Extra attributes for the row's outer element (a `data-*` id, drag-and-drop handlers, a `title`): the element that holds the control and its trailing actions. */
  rootProps?: Omit<HTMLAttributes<HTMLDivElement>, 'className'> & Record<`data-${string}`, string | boolean | undefined>;
  rootRef?: Ref<HTMLDivElement>;
  /** Content under the row on its own full-width line (sub-agents, tags); never inside the control. */
  children?: ReactNode;
  /** A second block inside the control, under the title (a result line that stays part of the click). */
  note?: ReactNode;
  /** ticket 1799: an inline rename field in place of the title: the row keeps its indent, leading mark, meta and height, stops being a control and hides its hover actions. */
  editor?: ReactNode;
}
export function Row({ variant = 'list', size = 'sm', title, titleFull, titleLines = 1, titleEnd, rail, titleData, description, descriptionLines = 1, leading, meta, trailing, trailingOnHover = true, trailingOverlay = false, oneBox = false, selected = false, accent = false, disabled = false, loading = false, href, onClick, className, controlProps, testId, rootProps, rootRef, children, note, editor, 'aria-describedby': ariaDescribedBy }: RowProps) {
  const editing = editor !== undefined && editor !== null;
  const interactive = !editing && (onClick !== undefined || href !== undefined);
  if (editing) trailing = undefined;
  const hoverTrail = Boolean(trailing) && trailingOnHover;
  // ticket 1339: the body takes the whole row at rest; while the row is active (hover, focus inside, a menu open) and its trailing actions show,
  // it narrows to the first column, so the title truncates to make room and the actions never sit on its words. Nothing else moves.
  const bodySpan = !trailing || trailingOverlay ? 'col-span-full' : hoverTrail ? undefined : 'col-span-1';
  const wraps = titleLines > 1;
  const inner = (
    <span data-row-body {...(hoverTrail && !trailingOverlay ? { 'data-reveal-narrow': '' } : {})} className={cn('row-start-1 flex min-w-0 gap-2', wraps ? 'items-start' : 'items-center', bodySpan)}>
      {loading ? <span aria-hidden data-row-leading className="inline-grid size-icon shrink-0 place-items-center"><Loader className="size-icon-status" /></span> : leading ? <span data-row-leading className="inline-grid size-icon shrink-0 place-items-center text-muted-foreground [&_svg:not([class*=size-])]:size-icon">{leading}</span> : null}
      {/* ticket 1345: the title keeps a floor (6rem, or half a narrow row) before `meta` may take room; meta then shrinks and cuts with "…". */}
      {editing ? <span data-row-editor className="flex min-w-0 flex-1 items-center">{editor}</span> : <span className={cn('flex min-w-0 flex-1 flex-col', meta ? 'min-w-[min(6rem,50%)]' : undefined)}>
        <Truncate text={titleFull && titleFull !== title ? withoutCutMark(title) : title} full={titleFull} lines={titleLines} className={cn('type-ui', selected ? 'text-foreground-strong' : 'text-foreground')} data-row-title="" {...titleData} {...(titleEnd ? { end: titleEnd } : {})} />
        {description ? <Truncate text={description} lines={descriptionLines} className="type-meta text-muted-foreground" data-row-description="" /> : null}
        {note}
      </span>}
      {meta ? <span data-row-meta className="ml-auto inline-flex h-5 min-w-0 shrink items-center justify-end overflow-hidden pl-2 text-right text-meta tabular-nums text-muted-foreground [&_*]:min-w-0 [&_span]:truncate">{meta}</span> : null}
    </span>
  );
  const frame = cn('col-span-full row-start-1 grid w-full min-w-0 grid-cols-subgrid items-center rounded-md px-2 text-left transition-quick', heights[size], (size === 'lg' || wraps) && 'py-1');
  const state = cn(
    interactive && !disabled && (oneBox ? '' : 'state-fill focus-ring-inset'),
    selected && !oneBox && (accent ? 'bg-accent-surface' : 'bg-overlay-selected'),
    disabled && 'pointer-events-none opacity-(--idx-effect-disabled-opacity)',
  );
  // The rail goes on whatever paints the row's fill, so a selected fill never covers it.
  const controlRail = oneBox ? {} : railProps(rail, controlProps?.style);
  const boxRail = oneBox ? railProps(rail, rootProps?.style) : {};
  const { className: controlClass, ...controlAll } = controlProps ?? {};
  // an editing row is not a control: no click, drag, menu or key handler of the row may fire while the field has the keyboard.
  const controlRest = editing ? Object.fromEntries(Object.entries(controlAll).filter(([k]) => !/^on[A-Z]/.test(k) && k !== 'draggable')) as typeof controlAll : controlAll;
  const common = {
    'data-selected': selected || undefined,
    'aria-current': selected && variant !== 'selectable' ? ('true' as const) : undefined,
    'aria-busy': loading || undefined,
    ...controlRest,
    ...controlRail,
    className: cn(frame, state, controlClass),
    ...(ariaDescribedBy ? { 'aria-describedby': ariaDescribedBy } : {}),
  };
  const control = editing ? <div {...(common as object)} data-editing="">{inner}</div> : href !== undefined
    ? (
      <a
        href={href}
        {...common}
        aria-disabled={disabled || undefined}
        tabIndex={disabled ? -1 : common.tabIndex}
        onClick={(e) => {
          if (disabled) { e.preventDefault(); return; }
          common.onClick?.(e);
        }}
      >{inner}</a>
    )
    : onClick !== undefined
      ? <button type="button" disabled={disabled} aria-pressed={variant === 'selectable' ? selected : undefined} onClick={onClick} {...common}>{inner}</button>
      : <div {...(common as object)}>{inner}</div>;
  return (
    <div ref={rootRef} {...revealGroup()} {...rootProps} {...boxRail} data-kit="row" data-variant={variant} data-size={size} data-testid={testId} data-interactive={interactive || undefined} data-one-box={oneBox || undefined} className={cn('group/row relative grid min-w-0 items-center', oneBox && cn('rounded-md transition-quick', interactive && !disabled && 'hover:bg-overlay-hover active:bg-overlay-pressed', selected && (accent ? 'bg-accent-surface' : 'bg-overlay-selected')), trailingOverlay ? 'grid-cols-[minmax(0,1fr)]' : 'grid-cols-[minmax(0,1fr)_auto] gap-x-1', className)}>
      {control}
      {trailing ? (
        <div data-row-trailing {...(hoverTrail ? { 'data-reveal': '' } : {})} className={cn('flex items-center gap-1', trailingOverlay ? cn('absolute top-0 right-2 layer-raised', trailingHeights[size]) : 'relative col-start-2 row-start-1 mr-1')}>{trailing}</div>
      ) : null}
      {children ? <div data-row-below className={cn('col-span-full w-full', oneBox && interactive && !disabled && 'cursor-pointer')} {...(oneBox && interactive && !disabled ? { onClick: (e: MouseEvent<HTMLElement>) => { if (!(e.target as HTMLElement).closest('button, a, input, textarea, select')) onClick?.(e); } } : {})}>{children}</div> : null}
    </div>
  );
}
