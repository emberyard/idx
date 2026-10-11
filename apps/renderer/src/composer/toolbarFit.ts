import { RENDERER } from '#config';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

export type PickerRole = 'model' | 'mode' | 'profile';
export interface PickerBox {
  role: PickerRole;
  /** Rendered chip width. */
  chip: number;
  /** Rendered (possibly truncated) label width. */
  label: number;
  /** Untruncated label width. */
  natural: number;
  /** The label's min width (the `picker-label-min` token). */
  min: number;
}
export interface ToolbarBox {
  /** Toolbar content width (padding excluded). */
  content: number;
  gap: number;
  pickers: PickerBox[];
  /** Attach + send/stop buttons. */
  actions: number;
  /** Untruncated hint width. */
  hint: number;
}

/**
 * Shrink order: profile → model → hide the queue hint → mode last. So the hint fits while the toolbar
 * can hold it with profile and model at their min label width and mode at its full label.
 * An unmeasured toolbar (width 0) counts as roomy.
 */
export function hintFits(b: ToolbarBox): boolean {
  if (b.content <= 0) return true;
  const pickers = b.pickers.reduce((sum, p) => sum + (p.chip - p.label) + (p.role === 'mode' ? p.natural : Math.min(p.natural, p.min)), 0)
    + b.gap * Math.max(0, b.pickers.length - 1);
  return b.content >= pickers + b.gap + b.hint + b.gap + b.actions;
}

/** Shrink order: profile, then model, then mode. */
export const SHRINK_ORDER: readonly PickerRole[] = ['profile', 'model', 'mode'];
const STEEP = RENDERER.toolbarShrinkSteps;

/**
 * flex-shrink per chip (in DOM order). Only the shortest prefix of SHRINK_ORDER that must give way shrinks;
 * the rest keep their full label (shrink 0), so a later chip never loses a sub-pixel (and an ellipsis) early.
 * Within the prefix, steep weights make the shrinking sequential.
 */
export function shrinkWeights(pickers: readonly PickerBox[], group: number, gap: number): number[] {
  const chrome = (p: PickerBox) => p.chip - p.label;
  const full = (p: PickerBox) => chrome(p) + p.natural;
  const least = (p: PickerBox) => chrome(p) + Math.min(p.natural, p.min);
  const gaps = gap * Math.max(0, pickers.length - 1);
  const rank = (p: PickerBox) => SHRINK_ORDER.indexOf(p.role);
  let active = SHRINK_ORDER.length - 1;
  for (let i = 0; i < SHRINK_ORDER.length; i++) {
    const need = pickers.reduce((sum, p) => sum + (rank(p) < i ? least(p) : full(p)), 0) + gaps;
    if (group + 0.5 >= need) { active = Math.max(0, i - 1); break; }
  }
  return pickers.map((p) => (rank(p) <= active ? STEEP[rank(p)] ?? 1 : 0));
}

const px = (v: string): number => Number.parseFloat(v) || 0;
const width = (el: Element | null): number => el?.getBoundingClientRect().width ?? 0;

/** The `picker-label-min` size token, read from the theme (never a literal). */
const labelMin = (): number => px(getComputedStyle(document.documentElement).getPropertyValue('--idx-size-picker-label-min'));

/**
 * Reads the toolbar's live geometry (data-picker / data-picker-label / data-actions / data-hint-probe) and pins
 * each chip's `--picker-min`: its chrome plus min(label, picker-label-min), so flex shrinking stops with an
 * ellipsis left (a label's own min-content would block shrinking entirely; min-width 0 would shrink it to nothing).
 */
export function measureToolbar(el: HTMLElement): ToolbarBox {
  const cs = getComputedStyle(el);
  const min = labelMin();
  // Measure free of the previous pass's pins: a chip held at a stale `--picker-min` (its label just changed or
  // went icon-only) would otherwise report that min as chrome and keep it forever.
  el.querySelectorAll<HTMLElement>('[data-picker]').forEach((c) => c.style.removeProperty('--picker-min'));
  el.querySelector<HTMLElement>('[data-pickers]')?.style.removeProperty('--pickers-min');
  const pickers = Array.from(el.querySelectorAll<HTMLElement>('[data-picker]')).map((chip): PickerBox => {
    const label = chip.querySelector<HTMLElement>('[data-picker-label]');
    const box: PickerBox = {
      role: chip.dataset.picker as PickerRole,
      chip: width(chip),
      label: width(label),
      natural: label?.scrollWidth ?? 0,
      min,
    };
    if (box.chip > 0) chip.style.setProperty('--picker-min', `${Math.ceil(box.chip - box.label + Math.min(box.natural, min))}px`);
    return box;
  });
  // The picker group never squeezes below its chips' minimums: past that the actions wrap to a second line.
  const gap = px(cs.columnGap);
  const group = el.querySelector<HTMLElement>('[data-pickers]');
  if (group) {
    const chips = Array.from(el.querySelectorAll<HTMLElement>('[data-picker]'));
    const weights = shrinkWeights(pickers, group.getBoundingClientRect().width, gap);
    chips.forEach((c, i) => c.style.setProperty('flex-shrink', String(weights[i] ?? 0), 'important'));
  }
  const mins = Array.from(el.querySelectorAll<HTMLElement>('[data-picker]')).map((c) => px(c.style.getPropertyValue('--picker-min')));
  if (group && mins.every((m) => m > 0)) group.style.setProperty('--pickers-min', `${Math.ceil(mins.reduce((a, b) => a + b, 0) + gap * Math.max(0, mins.length - 1))}px`);
  return {
    content: el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight),
    gap,
    pickers,
    actions: width(el.querySelector('[data-actions]')),
    hint: width(el.querySelector('[data-hint-probe]')),
  };
}

/**
 * Re-checks after a render that changed the toolbar's labels, and on resize. Measuring forces a synchronous
 * layout of the whole window, so renders that leave the labels alone (every keystroke, every streamed
 * message) skip it: with a long transcript mounted that layout cost ~20 ms per keystroke.
 */
export function useHintFits(ref: RefObject<HTMLElement | null>): boolean {
  const [fits, setFits] = useState(true);
  const measured = useRef<string | null>(null);
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    const labels = el.textContent ?? '';
    if (labels === measured.current) return;
    measured.current = labels;
    setFits(hintFits(measureToolbar(el)));
  });
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(() => setFits(hintFits(measureToolbar(el))));
    ro.observe(el);
    return () => ro.disconnect();
  }, [ref]);
  return fits;
}
