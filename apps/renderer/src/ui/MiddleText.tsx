import { useLayoutEffect, useRef } from 'react';
import { cn } from '../lib/cn';

/** Cut `name` to `max` characters in the middle, keeping its start and its extension ("4722216…fb.png"). `max` counts the "…". */
export function cutMiddle(name: string, max: number, tailChars = 2): string {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 8 ? name.slice(dot) : '';
  const stem = ext ? name.slice(0, dot) : name;
  const tail = stem.slice(-(ext ? tailChars : tailChars * 2)) + ext;
  const head = Math.max(1, max - 1 - tail.length);
  return `${name.slice(0, head)}…${tail}`;
}

/**
 * ticket 1338: one line of text that, when its box is narrower than the text, is cut in the MIDDLE to fit (start and extension both show).
 * An invisible full copy keeps the box as wide as the whole text would be, so a flex row can still shrink it evenly; the visible copy is cut to the
 * width that is left, measured, and again whenever that width changes. The accessible name is the whole text.
 */
export function MiddleText({ text, className }: { text: string; className?: string }) {
  const shown = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => {
    const el = shown.current;
    if (!el) return undefined;
    const fits = () => el.scrollWidth <= el.clientWidth + 0.5;
    const fit = () => {
      el.textContent = text;
      if (el.clientWidth === 0 || fits()) return;
      let lo = 3; let hi = text.length - 1; let best = cutMiddle(text, lo);
      while (lo <= hi) {
        const mid = (lo + hi) >> 1;
        el.textContent = cutMiddle(text, mid);
        if (fits()) { best = el.textContent; lo = mid + 1; } else hi = mid - 1;
      }
      el.textContent = best;
    };
    fit();
    const box = el.parentElement;
    const ro = typeof ResizeObserver === 'undefined' || !box ? null : new ResizeObserver(fit);
    if (box) ro?.observe(box);
    return () => ro?.disconnect();
  }, [text]);
  return (
    <span className={cn('relative block min-w-0 overflow-hidden whitespace-nowrap', className)}>
      <span aria-hidden className="invisible">{text}</span>
      <span ref={shown} aria-hidden data-middle-text className="absolute inset-0 overflow-hidden whitespace-nowrap">{text}</span>
      <span className="sr-only">{text}</span>
    </span>
  );
}
