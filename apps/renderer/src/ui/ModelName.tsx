import { modelMatchMarks } from '@idx/protocol/model-search';
import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { Marked } from './Listbox';
import { fitModelName, fontOf, measureText, roomOf, useFontsVersion } from './tabFit';

/**
 * ticket 1370: one line of a model name that is never unreadable. When it does not fit, the MIDDLE goes and the end stays whole (the tag, size
 * and quantisation are what tell two long names apart: `hf.co/acme…instruct-GGUF:Q5_K_M`). The letters a search matched are marked in what
 * is shown. The accessible name, and a copy, are always the whole name. Same measuring as `MiddleText` (ticket 1338).
 */
export function ModelName({ text, query, className, lead }: { text: string; query?: string | undefined; className?: string; /** ticket 1824: a leading word another chip already says (the harness); it is the first part cut. */ lead?: string | undefined }) {
  const box = useRef<HTMLSpanElement>(null);
  const shownRef = useRef<HTMLSpanElement>(null);
  const [shown, setShown] = useState(text);
  const fonts = useFontsVersion();
  const avail = useRef(0);
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return undefined;
    const fit = () => {
      if (el.clientWidth <= 0) { setShown(text); return; }
      avail.current = roomOf(el);
      const font = fontOf(el);
      setShown(fitModelName(text, avail.current, (s) => measureText(s, font), lead));
    };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [text, fonts, lead]);
  // Rule (ticket 1338): no letter is ever half hidden. If the drawn text still runs past the room (the canvas measured it a little
  // narrower than it paints), cut again by the excess.
  useLayoutEffect(() => {
    const el = box.current; const t = shownRef.current;
    if (!el || !t || el.clientWidth <= 0) return;
    // Fractional widths: a rounded offsetWidth hid a half letter.
    const excess = t.getBoundingClientRect().width - el.getBoundingClientRect().width;
    if (excess > 0.25 && shown.length > 3) {
      // Calibrate: the canvas under-measured this font by `ratio`; fit again with every width scaled by it (and a pixel to spare).
      const font = fontOf(el);
      const drawn = t.getBoundingClientRect().width;
      const ratio = Math.max(1, drawn / Math.max(1, measureText(shown, font)));
      avail.current = el.getBoundingClientRect().width - 1;
      const next = fitModelName(text, avail.current, (s) => measureText(s, font) * ratio, lead);
      if (next !== shown) setShown(next);
    }
  }, [shown, text, fonts, lead]); // a web font that loaded after the first fit paints wider than the fallback it was measured in
  const cut = shown !== text;
  const marks = query ? modelMatchMarks(query, shown) : [];
  return (
    <span ref={box} data-model-name data-middle-cut={cut ? '' : undefined} className={cn('block min-w-0 overflow-hidden whitespace-nowrap', className)}>
      <span ref={shownRef} aria-hidden={cut || undefined} data-middle-text className={cn('inline-block', cut && 'select-none')}>{marks.length > 0 ? <Marked text={shown} marks={marks} /> : shown}</span>
      <span aria-hidden data-middle-sizer data-full={text} className="invisible block h-0 overflow-hidden before:content-[attr(data-full)]" />
      {cut ? <span className="sr-only">{text}</span> : null}
    </span>
  );
}

/**
 * Ticket 1752: a model name in a picker row is never cut in the middle. The whole name is in the page (copy, screen readers, tests); when the
 * row is too narrow the end shows an ellipsis and the row's hover text carries the whole name. The search's letters stay marked.
 */
export function ModelNameEnd({ text, query, className }: { text: string; query?: string | undefined; className?: string }) {
  const marks = query ? modelMatchMarks(query, text) : [];
  return <span data-model-name data-end-cut className={cn('block min-w-0 max-w-full truncate', className)}>{marks.length > 0 ? <Marked text={text} marks={marks} /> : text}</span>;
}
