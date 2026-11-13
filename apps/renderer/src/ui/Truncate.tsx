import { memo, type ReactNode, type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { useAnchoredTooltip } from './Tooltip';

const overflows = (el: HTMLElement): boolean => el.scrollWidth > el.clientWidth + 1;

/**
 * One ResizeObserver for every truncating box. The browser delivers its entries once per frame, after
 * layout, so reading scrollWidth there never forces an extra layout; each box's check runs at most once.
 */
const watchers = new Map<Element, Set<() => void>>();
let shared: ResizeObserver | null = null;
function watchResize(el: Element, cb: () => void): () => void {
  if (typeof ResizeObserver === 'undefined') return () => undefined;
  shared ??= new ResizeObserver((entries) => {
    const due = new Set<() => void>();
    for (const e of entries) for (const f of watchers.get(e.target) ?? []) due.add(f);
    for (const f of due) f();
  });
  const set = watchers.get(el) ?? new Set();
  if (set.size === 0) shared.observe(el);
  set.add(cb);
  watchers.set(el, set);
  return () => {
    set.delete(cb);
    if (set.size > 0) return;
    watchers.delete(el);
    shared?.unobserve(el);
    if (watchers.size === 0) { shared?.disconnect(); shared = null; }
  };
}

/**
 * True while any of the measured boxes cuts its text off. Checked when `deps` (the text, the classes) change
 * and when a box resizes (the window, a panel or the sidebar moved), never on unrelated re-renders: every
 * check reads scrollWidth, which forces a layout of the whole window if the DOM changed since the last frame.
 */
export function useOverflowing(refs: readonly RefObject<HTMLElement | null>[], deps: readonly unknown[]): boolean {
  const [over, setOver] = useState(false);
  const live = useRef(refs);
  live.current = refs;
  const check = useCallback(() => setOver(live.current.some((r) => (r.current ? overflows(r.current) : false))), []);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` is the caller's content key
  useLayoutEffect(check, deps);
  useLayoutEffect(() => {
    const offs = live.current.flatMap((r) => (r.current ? [watchResize(r.current, check)] : []));
    return () => { for (const off of offs) off(); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- re-subscribe when the content key changes (a box may appear)
  }, [check, ...deps]);
  return over;
}

type TruncateProps = { text: string; /** ticket 180: more text than is shown (a chat's uncut title); always the hover text when it differs from `text`. */ full?: string | undefined; /** Two lines wrap; the full title is the tooltip only while the second line still cuts it. */ lines?: 1 | 2; children?: ReactNode; className?: string; id?: string; role?: string } & { [k: `data-${string}`]: string | boolean | undefined };

/**
 * One line that ends in "…" when it does not fit, with the full text in a kit tooltip only while it is
 * actually cut off (a tooltip on text you can already read is noise). A `full` string that differs from
 * `text` is the tooltip whenever the pointer is over it. Memoised: a parent re-render with the same text
 * does not re-render (or re-measure) it.
 */
export const TRUNCATE_VARIANTS = ['one-line', 'multi-line'] as const;
export const Truncate = memo(function Truncate({ text, full, lines = 1, children, className, id, role, ...data }: TruncateProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const over1 = useOverflowing(lines === 1 ? [ref] : [], [text, className, lines]);
  const [over2, setOver2] = useState(false);
  useLayoutEffect(() => {
    if (lines === 1) return;
    const el = ref.current;
    if (!el) return;
    // Line clamp reports the unwrapped width as scrollWidth, so a tooltip is owed whenever either axis is cut.
    const check = () => setOver2(el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
    check();
    return watchResize(el, check);
  }, [text, className, lines]);
  const over = lines > 1 ? over2 : over1;
  const tipText = full && full !== text ? full : over ? text : undefined;
  const tip = useAnchoredTooltip(tipText, ref);
  return (
    <span ref={ref} id={id} role={role} data-kit="truncate" data-variant={lines > 1 ? 'multi-line' : 'one-line'} {...data} {...tip.handlers} {...(tip.describedBy ? { 'aria-describedby': tip.describedBy } : {})} className={cn('min-w-0', lines > 1 ? 'line-clamp-2 text-ellipsis whitespace-normal break-words' : 'truncate', className)}>
      {children ?? text}
      {tip.node}
    </span>
  );
});

/** Splits a path into its folder part (with the trailing slash) and its last segment. */
export function splitPath(path: string): { dir: string; base: string } {
  const i = path.replace(/\/+$/, '').lastIndexOf('/');
  return i < 0 ? { dir: '', base: path } : { dir: path.slice(0, i + 1), base: path.slice(i + 1) };
}

/**
 * A path that loses its folders before its file name: "src/some/ver…/long-file-name.ts". The folder part shrinks
 * and ellipsizes first; the name only ellipsizes once the folders are gone. Full path on hover while cut off.
 */
export const TruncatePath = memo(function TruncatePath({ path, className }: { path: string; className?: string }) {
  const anchor = useRef<HTMLSpanElement>(null);
  const dirRef = useRef<HTMLSpanElement>(null);
  const baseRef = useRef<HTMLSpanElement>(null);
  const over = useOverflowing([dirRef, baseRef], [path, className]);
  const { dir, base } = splitPath(path);
  const tip = useAnchoredTooltip(over ? path : undefined, anchor);
  return (
    <span ref={anchor} data-path className={cn('flex min-w-0', className)} {...tip.handlers} {...(tip.describedBy ? { 'aria-describedby': tip.describedBy } : {})}>
      {dir ? <span ref={dirRef} className="min-w-0 shrink truncate">{dir}</span> : null}
      <span ref={baseRef} className="min-w-0 max-w-full shrink-0 truncate">{base}</span>
      {tip.node}
    </span>
  );
});
