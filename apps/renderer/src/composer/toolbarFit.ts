import { RENDERER } from '#config';
import { type RefObject, useLayoutEffect, useRef, useState } from 'react';

export type PickerRole = 'model' | 'mode' | 'profile' | 'settings' | 'effort' | 'account';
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
 * Shrink order: (Chat settings word) → profile → model → hide the queue hint → mode last. So the hint fits while the toolbar
 * can hold it with profile and model at their min label width and mode at its full label.
 * An unmeasured toolbar (width 0) counts as roomy.
 */
export function hintFits(b: ToolbarBox): boolean {
  if (b.content <= 0) return true;
  const pickers = b.pickers.reduce((sum, p) => sum + (p.chip - p.label) + (p.role === 'mode' ? p.natural : Math.min(p.natural, p.min)), 0)
    + b.gap * Math.max(0, b.pickers.length - 1);
  return b.content >= pickers + b.gap + b.hint + b.gap + b.actions;
}

/** Shrink order: profile, then model, then mode. The Chat settings chip (ticket 504) is outside it: its word always gives way first. */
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
  const lead = (p: PickerBox) => p.role === 'settings';
  let active = SHRINK_ORDER.length - 1;
  for (let i = 0; i < SHRINK_ORDER.length; i++) {
    const need = pickers.reduce((sum, p) => sum + (lead(p) || rank(p) < i ? least(p) : full(p)), 0) + gaps;
    if (group + 0.5 >= need) { active = Math.max(0, i - 1); break; }
  }
  return pickers.map((p) => (lead(p) ? RENDERER.toolbarSettingsShrink : rank(p) <= active ? STEEP[rank(p)] ?? 1 : 0));
}

/**
 * ticket 484: the label minimum every chip may keep so that the chips' minimums (chrome plus min(label, `min`)) and the gaps still
 * fit `available`. It is `min` while that fits; in a pane too narrow for that (a splitter dragged to its end) the labels give way
 * together, down to icon-only, so the picker group never pokes out of its container. A chip is never hidden: its title still names it.
 */
export function fittedLabelMin(pickers: readonly Pick<PickerBox, 'chip' | 'label' | 'natural'>[], available: number, gap: number, min: number): number {
  if (available <= 0) return min;
  const gaps = gap * Math.max(0, pickers.length - 1);
  const total = (m: number) => pickers.reduce((sum, p) => sum + (p.chip - p.label) + Math.min(p.natural, m), 0) + gaps;
  let m = min;
  while (m > 0 && total(m) > available) m--;
  return m;
}

/**
 * ticket 484: the width the picker group really gets. Never read it off the live group: while the pins are cleared for measuring, the
 * group's own min-content (every label at full length) is its minimum, so it wraps below the actions and reports a whole row
 * (ticket 484: the Mode chip then kept shrink 0 in a narrow pane and poked 15 px out). The group shares its row with the other
 * toolbar items only when its pinned minimums fit beside them; otherwise it has the row alone.
 */
export function groupRoom(content: number, minSum: number, aside: readonly number[], gap: number): number {
  const beside = aside.reduce((sum, w) => sum + w + gap, 0);
  return minSum + beside <= content ? content - beside : content;
}

/**
 * ticket 632 (C1): the order chips give up their word when the toolbar cannot hold every label in full. A chip is never ellipsised
 * (`Clau…`, `Effort: Defa…`) at a normal composer width: it shows its whole label or only its icon (title and aria-label still name it).
 * Effort first (ticket 793: a dead or secondary word gives way before the CLI name), then Chat settings, then the CLI, then Model, Mode last.
 */
export const ICON_ORDER: readonly PickerRole[] = ['effort', 'account', 'settings', 'profile', 'model', 'mode'];

/**
 * Which chips go icon-only so that the rest keep their full label. `aside` = widths of the toolbar's other in-flow items (the
 * actions): the group sits beside them while its chips fit there; otherwise the actions wrap and the group has the whole row.
 * An unmeasured toolbar (width 0) changes nothing.
 */
export function iconOnlyRoles(pickers: readonly Pick<PickerBox, 'role' | 'chip' | 'label' | 'natural'>[], content: number, aside: readonly number[], gap: number): Set<PickerRole> {
  const out = new Set<PickerRole>();
  if (content <= 0 || pickers.length === 0) return out;
  const gaps = gap * Math.max(0, pickers.length - 1);
  const chromeOf = (p: Pick<PickerBox, 'chip' | 'label'>) => p.chip - p.label;
  const full = pickers.reduce((sum, p) => sum + chromeOf(p) + p.natural, 0) + gaps;
  const allIcons = pickers.reduce((sum, p) => sum + chromeOf(p), 0) + gaps;
  const beside = content - aside.reduce((sum, w) => sum + w + gap, 0);
  const room = allIcons <= beside ? beside : content;
  let total = full;
  for (const role of ICON_ORDER) {
    if (total <= room) break;
    for (const p of pickers) {
      if (p.role === role && p.natural > 0) { total -= p.natural; out.add(role); }
    }
  }
  return out;
}

const px = (v: string): number => Number.parseFloat(v) || 0;
const width = (el: Element | null): number => el?.getBoundingClientRect().width ?? 0;
/**
 * ticket 1340: what a toolbar item takes beside the chips. The v5 row puts the mode chip inside the lead and the model chip inside the trail,
 * so an item's own width already holds those chips; counted again as "aside" they were paid for twice and the model chip went icon-only
 * in a roomy message box (the name gone, only "· Work" left).
 */
const asideWidth = (el: Element): number => width(el) - Array.from(el.querySelectorAll('[data-picker]')).reduce((sum, c) => sum + width(c), 0);

/** ticket 2035: what gives way when the row cannot hold every word, in this order. The account goes before the model is cut; its mark and the hover still say it. */
const FOLD_ORDER = ['hint', 'effort', 'account', 'mode'] as const;
/** Near a plan limit the account's name outlasts the limit's words: a limit with no account beside it says nothing. Its window goes first, then the figure
 * (the amber and the hover stay). */
const FOLD_ORDER_NEAR = ['hint', 'effort', 'mode', 'window', 'left', 'account'] as const;

/** Lists on the row (`data-tight`) the words that must go so the model's name is whole. The right cluster is measured at the width it would like to have.
 * False: this row has no right cluster, or no width yet. */
function foldWords(el: HTMLElement, room: number, gap: number): boolean {
  delete el.dataset.tight;
  const trail = el.querySelector<HTMLElement>('[data-trail]');
  if (!trail || room <= 0) return false;
  trail.style.flex = 'none';
  trail.style.width = 'max-content';
  const over = (): boolean => {
    const kids = Array.from(el.children).filter((c) => getComputedStyle(c).position !== 'absolute').map(width).filter((w) => w > 0);
    return kids.reduce((sum, w) => sum + w, 0) + gap * Math.max(0, kids.length - 1) > room + 0.5;
  };
  const order: readonly string[] = el.querySelector('[data-picker-left]') ? FOLD_ORDER_NEAR : FOLD_ORDER;
  for (let n = 1; n <= order.length && over(); n++) el.dataset.tight = order.slice(0, n).join(' ');
  trail.style.removeProperty('flex');
  trail.style.removeProperty('width');
  return true;
}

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
  const gap = px(cs.columnGap);
  // ticket 632: forget last pass's icon-only choices too, then decide afresh from the full labels.
  el.querySelectorAll<HTMLElement>('[data-picker]').forEach((c) => {
    delete c.dataset.iconOnly;
    c.querySelector<HTMLElement>('[data-picker-label]')?.style.removeProperty('display');
    // ticket 1573: the account chip's own steps: name and time first, then the figure too (mark only).
    c.querySelectorAll<HTMLElement>('[data-picker-extra], [data-account-figure]').forEach((x) => x.style.removeProperty('display'));
  });
  const contentW = el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
  const folded = foldWords(el, contentW, gap);
  const groupEl = el.querySelector<HTMLElement>('[data-pickers]');
  const asideW = Array.from(el.children).filter((c) => c !== groupEl && getComputedStyle(c).position !== 'absolute').map(asideWidth);
  const fresh = Array.from(el.querySelectorAll<HTMLElement>('[data-picker]')).map((chip) => {
    const label = chip.querySelector<HTMLElement>('[data-picker-label]');
    return { chip, role: chip.dataset.picker as PickerRole, box: { role: chip.dataset.picker as PickerRole, chip: width(chip), label: width(label), natural: label?.scrollWidth ?? 0 } };
  });
  const icons = iconOnlyRoles(fresh.map((f) => f.box), contentW, asideW, gap);
  if (folded) icons.delete('mode'); // measured above, to the pixel
  for (const f of fresh) {
    if (!icons.has(f.role)) continue;
    f.chip.dataset.iconOnly = 'true';
    const label = f.chip.querySelector<HTMLElement>('[data-picker-label]');
    if (label) label.style.display = 'none';
    // ticket 1573: the account chip keeps its percent ("74%") when only the words give way; the mark alone when even that does not fit.
    f.chip.querySelectorAll<HTMLElement>('[data-picker-extra]').forEach((x) => { x.style.display = 'none'; });
    if (f.role === 'account') {
      const trail = f.chip.closest<HTMLElement>('[data-trail]');
      const over = el.scrollWidth > el.clientWidth + 1 || (trail !== null && trail.scrollWidth > trail.clientWidth + 1);
      if (over) { f.chip.dataset.iconOnly = 'mark'; f.chip.querySelectorAll<HTMLElement>('[data-account-figure]').forEach((x) => { x.style.display = 'none'; }); }
    }
  }
  const raw = Array.from(el.querySelectorAll<HTMLElement>('[data-picker]')).map((chip) => {
    const label = chip.querySelector<HTMLElement>('[data-picker-label]');
    return { chip, role: chip.dataset.picker as PickerRole, chipW: width(chip), label: width(label), natural: label?.scrollWidth ?? 0 };
  });
  const content = el.clientWidth - px(cs.paddingLeft) - px(cs.paddingRight);
  const fitted = fittedLabelMin(raw.map((r) => ({ chip: r.chipW, label: r.label, natural: r.natural })), content, gap, min);
  const pickers = raw.map((r): PickerBox => {
    if (r.chipW > 0) r.chip.style.setProperty('--picker-min', `${Math.ceil(r.chipW - r.label + Math.min(r.natural, fitted))}px`);
    return { role: r.role, chip: r.chipW, label: r.label, natural: r.natural, min: fitted };
  });
  // The picker group never squeezes below its chips' minimums: past that the actions wrap to a second line.
  const group = el.querySelector<HTMLElement>('[data-pickers]');
  const aside = Array.from(el.children).filter((c) => c !== group && getComputedStyle(c).position !== 'absolute').map(asideWidth);
  if (group) {
    const chips = Array.from(el.querySelectorAll<HTMLElement>('[data-picker]'));
    const minSum = chips.reduce((sum, c) => sum + px(c.style.getPropertyValue('--picker-min')), 0) + gap * Math.max(0, chips.length - 1);
    const weights = shrinkWeights(pickers, groupRoom(content, minSum, aside, gap), gap);
    chips.forEach((c, i) => c.style.setProperty('flex-shrink', String(weights[i] ?? 0), 'important'));
  }
  const mins = Array.from(el.querySelectorAll<HTMLElement>('[data-picker]')).map((c) => px(c.style.getPropertyValue('--picker-min')));
  if (group && mins.every((m) => m > 0)) group.style.setProperty('--pickers-min', `${Math.ceil(mins.reduce((a, b) => a + b, 0) + gap * Math.max(0, mins.length - 1))}px`);
  return {
    content,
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
    // A model name that arrives later changes the right cluster, not the row.
    const trail = el.querySelector('[data-trail]');
    if (trail) ro.observe(trail);
    return () => ro.disconnect();
  }, [ref]);
  return fits;
}
