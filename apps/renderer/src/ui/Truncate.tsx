import { type ReactNode, type RefObject, useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';

const overflows = (el: HTMLElement): boolean => el.scrollWidth > el.clientWidth + 1;

/**
 * True while any of the measured boxes cuts its text off. Re-checked after every render (the text changed) and
 * whenever a box resizes (the window, a panel or the sidebar moved).
 */
export function useOverflowing(refs: readonly RefObject<HTMLElement | null>[]): boolean {
  const [over, setOver] = useState(false);
  const check = () => setOver(refs.some((r) => (r.current ? overflows(r.current) : false)));
  useLayoutEffect(check);
  useLayoutEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(check);
    for (const r of refs) if (r.current) ro.observe(r.current);
    return () => ro.disconnect();
  }, []); // the refs are stable; `check` reads them live
  return over;
}

/**
 * One line that ends in "…" when it does not fit, with the full text as its hover title only while it is
 * actually cut off (a title on text you can already read is noise).
 */
export function Truncate({ text, children, className, ...data }: { text: string; children?: ReactNode; className?: string } & { [k: `data-${string}`]: string | boolean | undefined }) {
  const ref = useRef<HTMLSpanElement>(null);
  const over = useOverflowing([ref]);
  return <span ref={ref} {...data} title={over ? text : undefined} className={cn('min-w-0 truncate', className)}>{children ?? text}</span>;
}

/** Splits a path into its folder part (with the trailing slash) and its last segment. */
export function splitPath(path: string): { dir: string; base: string } {
  const i = path.replace(/\/+$/, '').lastIndexOf('/');
  return i < 0 ? { dir: '', base: path } : { dir: path.slice(0, i + 1), base: path.slice(i + 1) };
}

/**
 * A path that loses its folders before its file name: "src/some/ver…/long-file-name.ts". The folder part shrinks
 * and ellipsizes first; the name only ellipsizes once the folders are gone. Full path on hover while cut off.
 */
export function TruncatePath({ path, className }: { path: string; className?: string }) {
  const dirRef = useRef<HTMLSpanElement>(null);
  const baseRef = useRef<HTMLSpanElement>(null);
  const over = useOverflowing([dirRef, baseRef]);
  const { dir, base } = splitPath(path);
  return (
    <span title={over ? path : undefined} data-path className={cn('flex min-w-0', className)}>
      {dir ? <span ref={dirRef} className="min-w-0 shrink truncate">{dir}</span> : null}
      <span ref={baseRef} className="min-w-0 max-w-full shrink-0 truncate">{base}</span>
    </span>
  );
}
