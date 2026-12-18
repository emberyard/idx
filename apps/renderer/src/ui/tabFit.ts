import { size } from '@idx/tokens';
import { useLayoutEffect, useMemo, useState } from 'react';

/**
 * ticket 1338: how a pane tab row sizes its tabs (Browser and Opened). A tab is as wide as its parts: left padding, icon, gap, the whole name,
 * then the close button (front tab) or right padding (others, whose × only overlays on hover). Never under `browser-tab-min`, never over
 * `browser-tab-max`. When the row is short, the other tabs level down first; the front tab shrinks only once they are all at the minimum.
 */
const px = (k: string): number => Number.parseFloat((size as Record<string, string>)[k] ?? '0');
const UNIT = px('spacing') || 4;
export const TAB = {
  min: px('browser-tab-min'), max: px('browser-tab-max'), icon: px('icon-sm'), close: px('control-xs'),
  padL: UNIT * 2, padR: UNIT * 2, gap: UNIT,
} as const;

/**
 * ticket 1551: a row that cannot give even one tab its minimum (four panes at 1728: the Browser tab, its "All tabs" count and the pane's buttons share about
 * 110 px) lets the tab's icon go, so its name keeps that room: 72 px of name instead of 52 ("Quart…" is not which page is in front). A row with room keeps it.
 */
export function tabKeepsIcon(room: number): boolean {
  return !(room > 0 && room < TAB.min);
}

/** A tab's natural width for a name `textWidth` px wide (not yet capped). */
export function tabNaturalWidth(textWidth: number, front: boolean): number {
  return TAB.padL + TAB.icon + TAB.gap + Math.ceil(textWidth) + (front ? TAB.gap + TAB.close : TAB.padR);
}

/** The px a name keeps when its tab is `width` wide. */
export function tabTextWidth(width: number, front: boolean): number {
  return Math.max(0, width - (TAB.padL + TAB.icon + TAB.gap + (front ? TAB.gap + TAB.close : TAB.padR)));
}

/**
 * The widths of the tabs shown, in order: each its natural width within [min, max]. If they do not fit in `room` (with `gap` between them),
 * the tabs other than `front` level down evenly (the widest first) to `min`; only then does the front tab give way, down to `min`.
 */
export function layoutTabs(naturals: readonly number[], front: number, room: number, gap: number, min: number = TAB.min, max: number = TAB.max): number[] {
  const w = naturals.map((n) => Math.min(Math.max(Math.ceil(n), min), max));
  const over = (): number => w.reduce((a, b) => a + b, 0) + gap * Math.max(0, w.length - 1) - room;
  const level = (idx: number[]): void => {
    const need = over();
    if (need <= 0 || idx.length === 0) return;
    const cut = (l: number): number => idx.reduce((s, i) => s + (w[i]! - Math.max(min, Math.min(w[i]!, l))), 0);
    let lo = min; let hi = Math.max(min, ...idx.map((i) => w[i]!));
    if (cut(min) <= need) { for (const i of idx) w[i] = Math.min(w[i]!, min); return; }
    for (let k = 0; k < 30; k++) { const mid = (lo + hi) / 2; if (cut(mid) >= need) lo = mid; else hi = mid; }
    for (const i of idx) w[i] = Math.max(min, Math.min(w[i]!, Math.floor(lo)));
  };
  level(w.map((_, i) => i).filter((i) => i !== front));
  if (front >= 0 && front < w.length) level([front]);
  return w;
}

/**
 * A name cut in the MIDDLE to fit `avail` px: its start, "…", its end, and its whole extension (an extension is never cut). The end keeps as
 * many letters as the start, or one fewer. `measure` returns a string's px width.
 */
export function fitMiddle(text: string, avail: number, measure: (s: string) => number): string {
  if (measure(text) <= avail) return text;
  const dot = text.lastIndexOf('.');
  const ext = dot > 0 && text.length - dot <= 8 ? text.slice(dot) : '';
  const stem = ext ? text.slice(0, dot) : text;
  const make = (h: number, t: number): string => `${stem.slice(0, h)}…${t > 0 ? stem.slice(stem.length - t) : ''}${ext}`;
  let best = make(1, 0);
  for (let n = 1; n * 2 < stem.length; n++) {
    const both = make(n, n);
    if (measure(both) > avail) break;
    best = both;
    const more = make(n + 1, n);
    if (n * 2 + 1 < stem.length && measure(more) <= avail) best = more;
  }
  return best;
}

/**
 * Ticket 1370: how many end letters of a model name are never cut: its tag after the last `:` (`:70b-instruct-q4_K_M`), else its last
 * two `-` parts (`32b-Q5`). Between long names it is the end that differs (size, quantisation), so the end stays and the middle goes.
 */
export function modelTailLength(name: string): number {
  const colon = name.lastIndexOf(':');
  if (colon > 0 && name.length - colon <= 28) return name.length - colon;
  const parts = name.split(/(?=[-_/])/);
  const tail = parts.slice(-2).join('');
  return Math.min(name.length - 1, Math.max(6, Math.min(tail.length, 20)));
}

/** Ticket 1370: `fitMiddle` for a model name: its tail (`modelTailLength`) always stays whole; the start fills what is left, then the tail grows. */
export function fitModelName(text: string, avail: number, measure: (s: string) => number, lead?: string): string {
  if (measure(text) <= avail) return text;
  // ticket 1824: the harness word ("Gemini") already sits in the chip beside it, so it is the first part to go; the model's own name stays whole.
  if (lead && text.length > lead.length + 1 && text.toLowerCase().startsWith(`${lead.toLowerCase()} `)) return fitModelName(text.slice(lead.length + 1).trimStart(), avail, measure);
  const tailMin = modelTailLength(text);
  const make = (h: number, t: number): string => `${text.slice(0, h)}…${text.slice(text.length - t)}`;
  if (measure(make(1, tailMin)) > avail) return fitMiddle(text, avail, measure);
  let h = 1;
  let t = tailMin;
  // Grow the start up to as long as the tail, then both in turn.
  while (h + t + 1 < text.length) {
    const growHead = h <= t;
    const next = growHead ? make(h + 1, t) : make(h, t + 1);
    if (measure(next) > avail) {
      if (!growHead) break;
      const other = make(h, t + 1);
      if (h + t + 1 >= text.length || measure(other) > avail) break;
      t += 1; continue;
    }
    if (growHead) h += 1; else t += 1;
  }
  return make(h, t);
}

/** The canvas font of an element (built from its parts: the computed `font` shorthand can be empty), with its letter spacing after a "|". */
/**
 * Ticket 1402: the room a cut text has, in fractional layout pixels. `clientWidth` is rounded DOWN, so a box exactly as wide as its text
 * (47.05 px for "Claude", measured in the real app) read 47 and the text was cut ("Cl…de", "Op…5.5") with nothing actually missing. The
 * computed width is the layout width (never scaled by a transform, unlike getBoundingClientRect), minus padding and border when it
 * includes them. `ROOM_SLACK_PX` absorbs the canvas-vs-layout rounding noise only (a quarter pixel never hides a letter).
 */
export const ROOM_SLACK_PX = 0.25;
export function roomOf(el: Element, reserve = 0): number {
  const cs = getComputedStyle(el);
  const w = parseFloat(cs.width);
  if (Number.isFinite(w) && w > 0) {
    const edge = cs.boxSizing !== 'content-box' ? ['paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderRightWidth'].reduce((sum, k) => sum + (parseFloat(cs[k as 'paddingLeft']) || 0), 0) : 0;
    return w - edge - reserve + ROOM_SLACK_PX;
  }
  // No computed width (a test DOM): the drawn width, else the rounded one.
  const r = el.getBoundingClientRect().width;
  return (r > 0 ? r : el.clientWidth) - reserve + ROOM_SLACK_PX;
}

export function fontOf(el: Element): string {
  const cs = getComputedStyle(el);
  const font = `${cs.fontStyle} ${cs.fontWeight} ${cs.fontSize} ${cs.fontFamily}`.trim();
  return cs.letterSpacing && cs.letterSpacing !== 'normal' ? `${font}|${cs.letterSpacing}` : font;
}

/** Text widths in a font, measured once each (a canvas when there is one; an estimate when there is not, as in tests). */
const cache = new Map<string, number>();
/** Bumped when a web font finishes loading: widths measured before it were measured in a fallback font. */
let fontsVersion = 0;
const fontListeners = new Set<() => void>();
if (typeof document !== 'undefined' && document.fonts) {
  const bump = (): void => { cache.clear(); fontsVersion++; for (const fn of fontListeners) fn(); };
  document.fonts.addEventListener?.('loadingdone', bump);
  void document.fonts.ready?.then(bump);
}
/** Re-renders when fonts finish loading, so widths are measured again in the real font. */
export function useFontsVersion(): number {
  const [v, setV] = useState(fontsVersion);
  useLayoutEffect(() => { const fn = () => setV(fontsVersion); fontListeners.add(fn); fn(); return () => { fontListeners.delete(fn); }; }, []);
  return v;
}
let ctx: CanvasRenderingContext2D | null | undefined;
let baseSpacing = '';
export const ESTIMATE_CHAR_PX = 7;
export function measureText(text: string, font: string): number {
  const key = `${font}\n${text}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  if (ctx === undefined) {
    try { ctx = typeof document === 'undefined' || /jsdom/i.test(navigator.userAgent) ? null : document.createElement('canvas').getContext('2d'); } catch { ctx = null; }
    baseSpacing = (ctx as (CanvasRenderingContext2D & { letterSpacing?: string }) | null)?.letterSpacing ?? '';
  }
  let w = text.length * ESTIMATE_CHAR_PX;
  if (ctx && font) {
    const [f, spacing] = font.split('|');
    ctx.font = f ?? '';
    // No spacing: back to the canvas's own default, read when it was made.
    if ('letterSpacing' in ctx) (ctx as CanvasRenderingContext2D & { letterSpacing: string }).letterSpacing = spacing ?? baseSpacing;
    w = ctx.measureText(text).width;
  }
  if (cache.size > 2000) cache.clear();
  cache.set(key, w);
  return w;
}

/** The font a tab name is drawn in, read from a rendered tab of the row (empty until one is on screen). */
export function useTabFont(row: HTMLElement | null, count: number): string {
  const [font, setFont] = useState('');
  useLayoutEffect(() => {
    const tab = row?.querySelector<HTMLElement>('[role="tab"]');
    const f = tab ? fontOf(tab) : '';
    if (f && f !== font) setFont(f);
  }, [row, count, font]);
  return font;
}

/** The widths of a row's shown tabs (`names` in order, `front` the index of the tab in front), or null until the row has been measured. */
export function useTabWidths(names: readonly string[], front: number, room: number, font: string): number[] | null {
  const key = names.join('\n');
  const fonts = useFontsVersion();
  return useMemo(() => {
    if (!(room > 0) || names.length === 0) return null;
    const naturals = names.map((n, i) => tabNaturalWidth(measureText(n, font), i === front));
    return layoutTabs(naturals, front, room, TAB.gap);
  }, [key, front, room, font, fonts]); // eslint-disable-line react-hooks/exhaustive-deps
}
