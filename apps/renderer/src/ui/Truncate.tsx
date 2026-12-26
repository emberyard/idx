import { memo, type ReactNode, type RefObject, useCallback, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { MiddleText } from './MiddleText';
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

/**
 * True while the box cuts its text off by height (a line-clamped paragraph). Checked when `deps` change and when the box resizes,
 * through the same shared observer as `Truncate`, so a window that gets wider un-clamps a paragraph that now fits.
 */
export function useClamped(ref: RefObject<HTMLElement | null>, deps: readonly unknown[]): boolean {
  const [clamped, setClamped] = useState(false);
  // eslint-disable-next-line react-hooks/exhaustive-deps -- `deps` is the caller's content key
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const check = () => setClamped(el.scrollHeight > el.clientHeight + 1);
    check();
    return watchResize(el, check);
  }, deps);
  return clamped;
}

/** A title the host or a list already cut ends in a literal "…". The box adds its own when it clips, so the literal one is dropped: no "……". */
export function withoutCutMark(text: string): string {
  return text.replace(/\s*(?:\u2026|\.{3})$/u, '');
}

type TruncateProps = { text: string; /** ticket 180: more text than is shown (a chat's uncut title); always the hover tooltip when it differs from `text`. */ full?: string | undefined; /** Two or three lines wrap; the full title is the tooltip only while the last line still cuts it. */ lines?: 1 | 2 | 3; children?: ReactNode; /** ticket 2030: words that run on after the text, inside the same lines (a waiting row's state). */ end?: ReactNode; className?: string } & { [k: `data-${string}`]: string | boolean | undefined };

/**
 * One line that ends in "…" when it does not fit, with the full text in the kit tooltip only while it is
 * actually cut off (a tooltip on text you can already read is noise; ticket 1191: the kit tooltip, not the browser title). Memoised: a parent re-render with the
 * same text does not re-render (or re-measure) it.
 */
export const TRUNCATE_VARIANTS = ['one-line', 'multi-line'] as const;
export const Truncate = memo(function Truncate({ text, full, lines = 1, children, end, className, ...data }: TruncateProps) {
  const ref = useRef<HTMLSpanElement>(null);
  const [over, setOver] = useState(false);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // A clamped box reports the unwrapped width as scrollWidth, so a title is owed whenever either axis is cut.
    const check = () => setOver(el.scrollHeight > el.clientHeight + 1 || el.scrollWidth > el.clientWidth + 1);
    check();
    return watchResize(el, check);
  }, [text, className, lines, Boolean(end)]); // words leaving the box can end a cut
  const tipText = full && full !== text ? full : over ? text : undefined;
  // ticket 1191 (review of PR 1378): words the line does not show stay its accessible description (the old `title` gave that);
  // the tooltip then adds no aria-describedby, so a screen reader reads them once.
  const tip = useAnchoredTooltip(tipText, ref, { describe: !(full && full !== text) });
  // One ellipsis, from CSS. A string that already ends in dots must not grow a second one when the box also cuts it.
  // A title that fits is shown as written, its own dots included (it is the whole title).
  const shown = over ? text.replace(/(?:\s*(?:\.{3}|\u2026))+\s*$/u, '').trimEnd() : text;
  // Clamped lines, not text-overflow on one nowrap line: a nowrap box cuts at the pixel, so the cut can land
  // after a space and read "column …". A clamped box breaks at a word first, so the dots follow the word.
  return <span ref={ref} data-kit="truncate" data-variant={lines > 1 ? 'multi-line' : 'one-line'} {...data} {...tip.handlers} aria-describedby={tip.describedBy} aria-description={full && full !== text ? full : undefined} className={cn('min-w-0 text-ellipsis whitespace-normal [overflow-wrap:anywhere]', lines === 3 ? 'line-clamp-3' : lines === 2 ? 'line-clamp-2' : 'line-clamp-1', className)}>{children ?? shown}{end}{tip.node}</span>;
});

/** Splits a path into its folder part (with the trailing slash) and its last segment. */
export function splitPath(path: string): { dir: string; base: string } {
  const i = path.replace(/\/+$/, '').lastIndexOf('/');
  return i < 0 ? { dir: '', base: path } : { dir: path.slice(0, i + 1), base: path.slice(i + 1) };
}

/**
 * A path that loses its folders before its file name: "src/some/ver…/long-file-name.ts". The folder part shrinks
 * and ellipsizes first; once the folders are gone the name is cut in its MIDDLE (ticket 1345: its end, the extension or the folder's last
 * words, stays). Full path on hover while cut off.
 */
export const TruncatePath = memo(function TruncatePath({ path, className }: { path: string; className?: string }) {
  const box = useRef<HTMLSpanElement>(null);
  const dirRef = useRef<HTMLSpanElement>(null);
  const baseRef = useRef<HTMLSpanElement>(null);
  const over = useOverflowing([dirRef, baseRef], [path, className]);
  const { dir, base } = splitPath(path);
  const tip = useAnchoredTooltip(over ? path : undefined, box);
  return (
    <span ref={box} data-path className={cn('flex min-w-0', className)} {...tip.handlers} aria-describedby={tip.describedBy}>
      {dir ? <span ref={dirRef} className="min-w-0 shrink truncate">{dir}</span> : null}
      <span ref={baseRef} className="flex min-w-0 max-w-full shrink-0"><MiddleText text={base} tip={false} className="min-w-0 flex-1" /></span>
      {tip.node}
    </span>
  );
});
