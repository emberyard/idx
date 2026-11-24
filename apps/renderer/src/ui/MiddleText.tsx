import { useLayoutEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { fitMiddle, fontOf, measureText, roomOf, useFontsVersion } from './tabFit';
import { useAnchoredTooltip } from './Tooltip';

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
 * ticket 1338: one line of text cut in the MIDDLE to the width its box has (start, "…", end, whole extension), measured in its own font, so it
 * fills the box and no letter is ever half hidden. `reserve` px at the right end are left free (a close button that overlays them).
 * The accessible name is the whole text.
 */
export function MiddleText({ text, reserve = 0, className, tip: withTip = true }: { text: string; reserve?: number; className?: string; /** ticket 1191: false when a parent already shows the whole text in its own tooltip (a path). */ tip?: boolean }) {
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
      avail.current = roomOf(el, reserve);
      const font = fontOf(el);
      setShown(fitMiddle(text, avail.current, (s) => measureText(s, font)));
    };
    fit();
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    ro?.observe(el);
    return () => ro?.disconnect();
  }, [text, reserve, fonts]);
  // Rule: no letter is ever half hidden. If the drawn text still runs past the room (a font the canvas measured differently), cut again by the excess.
  useLayoutEffect(() => {
    const el = box.current; const t = shownRef.current;
    if (!el || !t || el.clientWidth <= 0) return;
    // Fractional widths on both sides (ticket 1402): a rounded offsetWidth against a rounded-down clientWidth read 1 px of overflow that was not there.
    const boxW = el.getBoundingClientRect().width;
    const scale = el.offsetWidth > 0 ? boxW / el.offsetWidth : 1; // a scaled container: `reserve` is in layout pixels
    const excess = t.getBoundingClientRect().width - (boxW - reserve * scale);
    if (excess > 0.25 && shown.length > 3) {
      const font = fontOf(el);
      avail.current -= Math.ceil(excess);
      const next = fitMiddle(text, avail.current, (s) => measureText(s, font));
      if (next !== shown) setShown(next);
    }
  }, [shown, text, reserve]);
  const cut = shown !== text;
  const tip = useAnchoredTooltip(cut && withTip ? text : undefined, box);
  // ticket 1345: the sizer (the whole text drawn by a pseudo-element, so it is not in the text content; invisible, no height) makes the box's natural width the WHOLE text's, as a truncating box has: in a
  // row that sizes by content it gets back its room when the row widens (the cut text alone would keep it narrow). The kit tooltip shows the whole text while cut.
  return (
    <span ref={box} {...tip.handlers} aria-describedby={tip.describedBy} data-middle-cut={cut ? '' : undefined} className={cn('block min-w-0 overflow-hidden whitespace-nowrap', className)}>
      {/* Uncut, the text is drawn once and read as is. Cut, the drawn copy is hidden from readers and from a copy (select-none); the whole text is read and copied. */}
      <span ref={shownRef} aria-hidden={cut || undefined} data-middle-text className={cn('inline-block', cut && 'select-none')}>{shown}</span>
      <span aria-hidden data-middle-sizer data-full={text} className="invisible block h-0 overflow-hidden before:content-[attr(data-full)]" />
      {cut ? <span className="sr-only">{text}</span> : null}
      {tip.node}
    </span>
  );
}
