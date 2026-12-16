import { ChevronRight } from 'lucide-react';
import { Tooltip } from './Tooltip';
import { createContext, type MouseEvent, type ReactNode, useCallback, useContext, useId, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { foldMemory, useFoldMemory } from '../store/foldMemory';
import { useFindReveal } from './findReveal';
import { Disclosure } from './Disclosure';

/**
 * ticket 245: the one fold pattern (design: Confluence "Folds and detail level"). A right chevron on the LEFT of the label that
 * rotates down when open, one size; the WHOLE header row is the button (at least control-sm tall); its name is the visible label
 * (`aria-expanded` and `aria-controls` say the rest, never a "Collapse X" aria-label); actions (Open in editor, Stop, Revert) sit
 * beside the button, never inside it. Enter and Space work because it is a native button. Toggling keeps the clicked header at
 * the same screen position (scroll anchoring on the header).
 *
 * State: a fold with a `scope` (the chat id, via FoldScope) remembers what the user did across chat switches, resume and reload;
 * without one it is plain local state. The user's click always wins over `defaultOpen`; until they click, the default (which may
 * change, e.g. a step that fails while streaming opens itself) decides.
 */

/** Who remembers the folds below (the chat id for the transcript). null / absent = local state only. */
export const FoldScopeContext = createContext<string | null>(null);
export const useFoldScope = (): string | null => useContext(FoldScopeContext);

export interface FoldState {
  open: boolean;
  /** The user opened or closed it by hand (their choice stands over the default). */
  touched: boolean;
  /** Props for the header button. */
  buttonProps: { type: 'button'; 'aria-expanded': boolean; 'aria-controls': string | undefined; onClick: (e: MouseEvent<HTMLElement>) => void };
  /** Props for the panel. */
  panelProps: { id: string };
  toggle: (e?: MouseEvent<HTMLElement>) => void;
}

/**
 * ticket 249: a fold whose state lives somewhere else (the sidebar keeps its folds in the window's nav, which is saved with the window's
 * layout). Same primitive, same chevron, same aria; only where the user's choice is remembered differs. A `value` of undefined means untouched (the default decides).
 */
export interface FoldMemory { value: boolean | undefined; set(open: boolean): void }

/** The nearest ancestor that scrolls vertically (the transcript, a panel). */
function scrollParent(el: Element | null): HTMLElement | null {
  for (let p = el?.parentElement ?? null; p; p = p.parentElement) {
    const oy = getComputedStyle(p).overflowY;
    if ((oy === 'auto' || oy === 'scroll') && p.scrollHeight > p.clientHeight) return p;
  }
  return null;
}

/**
 * A fold's open state. `id`: the stable fold id (null = local only). `defaultOpen`: what it does until the user clicks it.
 * `disabled`: nothing to open (the button is disabled and the state is closed).
 */
export function useFold(id: string | null, defaultOpen: boolean, opts: { disabled?: boolean; memory?: FoldMemory } = {}): FoldState {
  const scope = useFoldScope();
  const stored = useFoldMemory(id ? scope : null, id ?? '');
  const [local, setLocal] = useState<boolean | undefined>(undefined);
  const mine = opts.memory ? opts.memory.value : id && scope ? stored : local;
  const open = opts.disabled ? false : mine ?? defaultOpen;
  const panelId = useId();
  const anchor = useRef<{ el: HTMLElement; top: number } | null>(null);

  // Keep the clicked header where it was on screen: the content below it grows or shrinks, the header does not move.
  useLayoutEffect(() => {
    const a = anchor.current;
    if (!a) return;
    anchor.current = null;
    if (!a.el.isConnected) return;
    const delta = a.el.getBoundingClientRect().top - a.top;
    if (delta === 0) return;
    const scroller = scrollParent(a.el);
    if (scroller) scroller.scrollTop += delta;
  }, [open]);

  const toggle = useCallback((e?: MouseEvent<HTMLElement>) => {
    if (e) anchor.current = { el: e.currentTarget, top: e.currentTarget.getBoundingClientRect().top };
    if (opts.memory) opts.memory.set(!open);
    else if (id && scope) foldMemory.set(scope, id, !open);
    else setLocal(!open);
  }, [id, scope, open, opts.memory]);

  return {
    open, touched: mine !== undefined, toggle,
    buttonProps: { type: 'button', 'aria-expanded': open, 'aria-controls': open ? panelId : undefined, onClick: toggle },
    panelProps: { id: panelId },
  };
}

/** The chevron: right-pointing, rotates down when open. Decoration only (the button carries aria-expanded). */
export function FoldChevron({ open, className, size = 'md' }: { open: boolean; className?: string | undefined; /** `sm` is the 12 px collapsed-work chevron (ticket 1191). `md` is the 16 px row icon. */ size?: 'sm' | 'md' }) {
  return <ChevronRight aria-hidden data-fold-chevron data-chevron-size={size} className={cn(size === 'sm' ? 'size-icon-status' : 'size-icon', 'shrink-0 text-muted-foreground transition-quick', open && 'rotate-90', className)} />;
}

/** Classes of a header button: the whole row, at least control-sm tall, left aligned. */
export const FOLD_HEADER = 'flex min-h-control-sm w-full min-w-0 items-center gap-1.5 text-left text-sm transition-quick focus-ring-inset disabled:cursor-default';

export const FOLD_VARIANTS = ['default'] as const;

export interface FoldProps {
  /** Stable fold id (see foldMemory). Omit for local, forgotten state. */
  id?: string | undefined;
  /** Remembered elsewhere (ticket 249); wins over the scope. */
  memory?: FoldMemory | undefined;
  defaultOpen?: boolean | undefined;
  /** What the header says: noun, count, outcome, time. The button's accessible name is this text. */
  label: ReactNode;
  /** Nothing inside: the row shows no chevron and cannot be pressed. */
  disabled?: boolean | undefined;
  /** Buttons beside the header (never inside the toggle). */
  actions?: ReactNode;
  children?: ReactNode;
  className?: string | undefined;
  headerClassName?: string | undefined;
  panelClassName?: string | undefined;
  title?: string | undefined;
  'data-testid'?: string | undefined;
  /** Keep the panel in the page when closed, clipped, inert and hidden from readers (a failure report that Copy details still reads). */
  retain?: boolean | undefined;
}

/** A header row with a chevron and a panel under it. */
export function Fold({ id, memory, defaultOpen = false, label, disabled = false, actions, children, className, headerClassName, panelClassName, title, retain = false, ...rest }: FoldProps) {
  const fold = useFold(id ?? null, defaultOpen, { disabled, ...(memory ? { memory } : {}) });
  const panel = useRef<HTMLDivElement>(null);
  useFindReveal(panel, retain && !fold.open && !disabled, () => { if (!fold.open) fold.toggle(); }); // ticket 1713
  return (
    <div data-fold={id} data-kit="fold" data-variant="default" data-open={fold.open || undefined} className={cn('min-w-0', className)} {...rest}>
      <div data-fold-head className="flex min-w-0 items-center gap-1">
        <Tooltip bare describe={false} label={title ?? ''}>
          <button {...fold.buttonProps} disabled={disabled} aria-description={title}
            className={cn(FOLD_HEADER, 'text-muted-foreground hover:text-foreground', headerClassName)}>
            {disabled ? <span aria-hidden className="size-icon shrink-0" /> : <FoldChevron open={fold.open} />}
            {label}
          </button>
        </Tooltip>
        {actions}
      </div>
      {retain
        ? <div ref={panel} {...fold.panelProps} {...(fold.open ? {} : { inert: true, 'aria-hidden': true })} className={cn(!fold.open && 'h-0 overflow-hidden', panelClassName)}>{children}</div>
        : <Disclosure open={fold.open}><div {...fold.panelProps} className={panelClassName}>{children}</div></Disclosure>}
    </div>
  );
}

/**
 * ticket 1164 (wave 3, lane K3): the controlled disclosure toggle, for a "More" / "Advanced" / "Tools (3)" line whose open state lives in the caller (a panel that
 * stays mounted, a setting remembered elsewhere). Same chevron, 28 high, same ink and ring as the `Fold` header; the caller wires `aria-controls` to its panel.
 */
export const FOLD_TOGGLE_VARIANTS = ['default'] as const;
export function FoldToggle({ open, onToggle, controls, className, children, chevron = true, ...rest }: { open: boolean; onToggle: () => void; controls?: string | undefined; className?: string | undefined; children: ReactNode; /** ticket 1757: false = the caller draws its own chevron (a sidebar shelf heading swaps its icon for it on hover). */ chevron?: boolean } & Record<`data-${string}`, string | boolean | undefined>) {
  return (
    <button type="button" aria-expanded={open} aria-controls={controls} onClick={onToggle} data-kit="fold-toggle" data-variant="default" {...rest}
      className={cn('inline-flex min-h-control-sm w-fit items-center gap-1.5 rounded-md px-1 type-caption text-muted-foreground transition-quick hover:text-foreground focus-ring', className)}>
      {chevron ? <FoldChevron open={open} /> : null}
      {children}
    </button>
  );
}

/** The whole-row header of a `useFold` fold that is laid out by the caller (a licence list, an error list): the fold's own button props, the shared header classes. */
export const FOLD_HEADER_VARIANTS = ['default'] as const;
export function FoldHeader({ fold, className, children }: { fold: FoldState; className?: string | undefined; children: ReactNode }) {
  return <button {...fold.buttonProps} data-kit="fold-header" data-variant="default" className={cn(FOLD_HEADER, 'rounded-md', className)}>{children}</button>;
}
