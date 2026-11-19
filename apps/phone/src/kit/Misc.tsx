import { useId, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from 'react';
import { cx } from './cx';
import { Button } from './Button';

// ---------------------------------------------------------------------------------------------------------------------------------------------------------
// IDX-1164 (K4): Sheet, Toast (the 5 s Undo), Tabs (the bottom bar), Meter (usage), EmptyState, Loader and Skeleton of the phone web kit.
// ---------------------------------------------------------------------------------------------------------------------------------------------------------

/**
 * Sheet: the bottom sheet of the phone. `action` picks from a list, `confirm` asks before something is allowed, `review` is the red read-this-first sheet with the hold
 * button, `tall` is a form. The backdrop closes it on tap, Escape is the caller's. The panel is a `role="alertdialog"` (it asks a question) or a plain `dialog`.
 */
export const SHEET_VARIANTS = ['action', 'confirm', 'review', 'tall'] as const;
export type SheetVariant = (typeof SHEET_VARIANTS)[number];
export const SHEET_SIZES = { max: 90 } as const;
const SHEET_CLASS: Record<SheetVariant, string> = { action: 'sheet pick mode-pick', confirm: 'sheet sheet-confirm', review: 'sheet sheet-confirm sheet-high', tall: 'sheet' };
export function Sheet({ variant = 'confirm', onClose, asks = true, serious, edge, group, className, children, ...rest }: { variant?: SheetVariant; onClose(): void; asks?: boolean; /** The red edge of the Bypass confirmation. */ serious?: boolean; /** A coloured top edge (the ship sheet's third step is amber). */ edge?: 'medium'; /** `group`: a labelled group of choices (the mode picker): a section with role group; its title is the first child with `data-sheet-title`. */ group?: boolean | undefined; children: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'role' | 'onClick'>) {
  const panel = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const root = panel.current;
    if (!root) return;
    const title = root.querySelector<HTMLElement>('[data-sheet-title], h2');
    const target = title ?? root;
    if (target.tabIndex < 0) target.tabIndex = -1;
    target.focus({ preventScroll: true });
    root.scrollTop = 0;
  }, []);
  return (
    <div className="sheet-back" role="presentation" onClick={onClose} data-kit="sheet-backdrop">
      <section {...rest} ref={panel} role={group ? 'group' : asks ? 'alertdialog' : 'dialog'} aria-modal={group ? undefined : true} className={cx(SHEET_CLASS[variant], serious && 'card-serious', edge === 'medium' && 'sheet-medium', className)} data-kit="sheet" data-variant={variant} data-size="max" onClick={(e) => e.stopPropagation()}>{children}</section>
    </div>
  );
}
export function SheetSub({ className, ...rest }: HTMLAttributes<HTMLParagraphElement>) { return <p {...rest} className={cx('sheet-sub', className)} />; }

/** A labelled panel that opens on tap. The panel stays in the page so a reader can reach it without a pointer hover. */
export function Disclosure({ label, children, className, testId }: { label: ReactNode; children: ReactNode; className?: string; testId?: string }) {
  const id = useId();
  const [open, setOpen] = useState(false);
  return (
    <div className={cx('disclosure', className)} data-open={open || undefined}>
      <button type="button" aria-expanded={open} aria-controls={id} data-testid={testId} onClick={() => setOpen((v) => !v)}>{label}</button>
      <div id={id} className="disclosure-panel" hidden={!open}>{children}</div>
    </div>
  );
}
/** The buttons at the foot of a sheet: side by side, stacked (full width), or the ship sheet's pair. */
export function SheetActions({ layout = 'row', className, ...rest }: { layout?: 'row' | 'stack' | 'ship' } & HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={cx('sheet-actions', layout === 'stack' && 'sheet-actions-stack', layout === 'ship' && 'sheet-actions-ship', className)} />;
}

/** Toast: a line that appears for a moment. `undo` is the 5 s "Allowing... Undo" bar of a low-risk Allow. */
export const TOAST_VARIANTS = ['info', 'undo', 'error'] as const;
export function Toast({ variant = 'info', actionLabel, onAction, actionTestId, children, ...rest }: { variant?: 'info' | 'undo' | 'error'; actionLabel?: string; onAction?: () => void; actionTestId?: string; children: ReactNode } & Omit<HTMLAttributes<HTMLDivElement>, 'children'>) {
  return (
    <div role="status" {...rest} className="undo" data-kit="toast" data-variant={variant}>
      <span>{children}</span>
      {actionLabel && onAction ? <Button small variant="quiet" {...(actionTestId ? { 'data-testid': actionTestId } : {})} onClick={onAction}>{actionLabel}</Button> : null}
    </div>
  );
}

/** Tabs: the labelled bottom bar (an icon above a word, the current one in ink). `segmented` is the bar; `underline` is the same bar with an underline under the current tab. */
export const TABS_VARIANTS = ['segmented', 'underline'] as const;
export const TABS_SIZES = { regular: 49 } as const;
export function Tabs({ label, variant = 'segmented', children, ...rest }: { label: string; variant?: 'segmented' | 'underline'; children: ReactNode } & Omit<HTMLAttributes<HTMLElement>, 'children'>) {
  return <nav {...rest} className="tabbar" aria-label={label} data-kit="tabs" data-variant={variant} data-size="regular"><div className="tabbar-row">{children}</div></nav>;
}
export function Tab({ href, current, label, name, icon, count, ...rest }: { href: string; current: boolean; label: string; name: string; icon: ReactNode; count?: number } & Omit<HTMLAttributes<HTMLAnchorElement>, 'children'>) {
  return (
    <a {...rest} className="tab" href={href} aria-current={current ? 'page' : undefined} aria-label={label}>
      <span className="tab-icon">{icon}{count && count > 0 ? <span className="tab-count" aria-hidden>{count}</span> : null}</span>
      <span className="tab-label" aria-hidden>{name}</span>
    </a>
  );
}

/** Meter: a usage bar. `ok`, `near` (80 and over) and `reached` (100) are chosen by the caller from the Mac's numbers; unknown is a word, never a bar at zero. */
export const METER_VARIANTS = ['bar', 'ring', 'segmented'] as const;
export const METER_SIZES = { bar: 6 } as const;
export type MeterState = 'ok' | 'near' | 'reached';
export function Meter({ percent, state, label, valueText, variant = 'bar', head, children, ...rest }: { percent: number; state: MeterState; label: string; valueText?: string; /** `bar` is the usage bar; `ring` a 16 pt ring for a tight place; `segmented` ten steps. */ variant?: (typeof METER_VARIANTS)[number]; /** The label and value line above the bar (`MeterLine`). */ head?: ReactNode; /** What goes under the bar (when it resets). */ children?: ReactNode } & Omit<HTMLAttributes<HTMLDivElement>, 'children'>) {
  const aria = { role: 'progressbar', 'aria-valuemin': 0, 'aria-valuemax': 100, 'aria-valuenow': percent, 'aria-label': label, ...(valueText ? { 'aria-valuetext': valueText } : {}) } as const;
  return (
    <div {...rest} className="meter-row" data-kit="meter" data-variant={variant} data-size="bar" data-state={state}>
      {head}
      {variant === 'bar' ? <div className="meter" {...aria}><i style={{ width: `${percent}%` }} /></div>
        : <div className={variant === 'ring' ? 'meter-ring' : 'meter-steps'} style={{ ['--meter-pct' as string]: `${percent}%` }} {...aria} />}
      {children}
    </div>
  );
}
export function MeterLine({ label, value, state }: { label: string; value: string; state: MeterState }) {
  return <div className="meter-line"><span>{label}</span><b className={state === 'reached' ? 'meter-limit' : state === 'near' ? 'meter-warn' : ''}>{value}</b></div>;
}

/** EmptyState: one sentence, quiet (`page` pads it like a screen's body, `compact` sits inside a card). `lead` is the sentence that answers a question (Nothing needs you). */
export const EMPTY_STATE_VARIANTS = ['page', 'compact'] as const;
export function EmptyState({ variant = 'compact', lead, className, ...rest }: { variant?: 'page' | 'compact'; lead?: boolean } & HTMLAttributes<HTMLParagraphElement>) {
  return <p {...rest} className={cx('empty', variant === 'page' && 'empty-pad', lead && 'empty-lead', className)} data-kit="empty-state" data-variant={variant} />;
}
/** A sentence with its one action under it, in a card (search found nothing; no projects yet). */
export function EmptyBlock({ className, ...rest }: HTMLAttributes<HTMLDivElement>) { return <div {...rest} className={cx('empty-block', className)} data-kit="empty-state" data-variant="compact" />; }
/** A sentence and its action with no frame (Nothing needs you right now, New chat). */
export function EmptyAction({ className, ...rest }: HTMLAttributes<HTMLDivElement>) { return <div {...rest} className={cx('quiet-cta', className)} data-kit="empty-state" data-variant="page" />; }

/** Loader: the one 12 pt spinner, in ink. Named for screen readers only when a label is given. */
export const LOADER_VARIANTS = ['spinner'] as const;
export const LOADER_SIZES = { md: 16 } as const;
export function Loader({ label }: { label?: string }) {
  return <span className="loader" role={label ? 'img' : undefined} aria-label={label} aria-hidden={label ? undefined : true} data-testid="loader" data-kit="loader" data-variant="spinner" data-size="md" />;
}

/** Skeleton: grey placeholder blocks while the first lists load. `rows` shapes the first as the ask of a card and the others as list lines. */
export const SKELETON_VARIANTS = ['block', 'rows'] as const;
export function Skeleton({ rows, label, variant = 'rows', ...rest }: { rows: number; label: string; /** `block` is one grey block (a card that is loading); `rows` the list. */ variant?: (typeof SKELETON_VARIANTS)[number] } & Omit<HTMLAttributes<HTMLDivElement>, 'children'>) {
  if (variant === 'block') return <div role="status" aria-label={label} aria-busy="true" {...rest} className="skeleton-block" data-kit="skeleton" data-variant="block" />;
  return (
    <div className="skeleton" role="status" aria-label={label} data-testid="skeleton" {...rest} data-kit="skeleton" data-variant="rows" aria-busy="true">
      {Array.from({ length: rows }, (_, i) => (
        <div key={i} className={i === 0 ? 'skeleton-row skeleton-card' : 'skeleton-row skeleton-line'}>
          <i className={i === 0 ? 'sk-ask' : 'sk-title'} />
          <i className="sk-sub" />
        </div>
      ))}
    </div>
  );
}
