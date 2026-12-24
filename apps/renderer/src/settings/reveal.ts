import { SETTINGS_SEARCH } from '#config';
import { type RefObject, useEffect } from 'react';
import { create } from 'zustand';
import type { SettingsSection } from '../store/store';
import type { SettingEntry } from './settingsIndex';
import { type FocusAsk, focusAsk, moveFocus } from '../ui/focusPolicy';

/**
 * ticket 935, ticket 1165: the setting a search result or a deep link asked to show. The Settings page reads it: the page's Advanced fold opens itself, the
 * row (`data-setting-key`) or section (`data-settings-section`) scrolls to the middle of the page and is ringed for a moment (`data-setting-reveal`).
 * Rows not yet converted to the row components are still found by their label. `nonce` lets the same result be chosen twice.
 */
export interface RevealTarget {
  page: SettingsSection; title?: string; key?: string; section?: string; row?: string; block?: string; fold?: boolean | string; lab?: string; isPage?: boolean; nonce: number;
}
type Shown = Pick<SettingEntry, 'page' | 'title' | 'key' | 'section' | 'row' | 'block' | 'fold' | 'lab' | 'isPage'>;
const pick = (e: Shown): Omit<RevealTarget, 'nonce'> => ({
  page: e.page, title: e.title,
  ...(e.key ? { key: e.key } : {}), ...(e.section ? { section: e.section } : {}), ...(e.row ? { row: e.row } : {}), ...(e.block ? { block: e.block } : {}),
  ...(e.fold ? { fold: e.fold } : {}), ...(e.lab ? { lab: e.lab } : {}), ...(e.isPage ? { isPage: true } : {}),
});
export const useSettingReveal = create<{ target: RevealTarget | null; show(e: Shown): void; showRoute(page: SettingsSection, r: { section?: string; key?: string; lab?: string }): void; done(): void }>((set, get) => ({
  target: null,
  show: (e) => set({ target: { ...pick(e), nonce: (get().target?.nonce ?? 0) + 1 } }),
  showRoute: (page, r) => set({ target: { page, ...(r.key ? { key: r.key } : {}), ...(r.section ? { section: r.section } : {}), ...(r.lab ? { lab: r.lab } : {}), nonce: (get().target?.nonce ?? 0) + 1 } }),
  done: () => set({ target: null }),
}));

/** The element a target names on the page in `root`: a row by its key, a section by its name, a Labs row, a titled block, else the row with that label. */
export function findTarget(root: ParentNode, t: RevealTarget): HTMLElement | null {
  const one = (sel: string) => root.querySelector<HTMLElement>(sel);
  // A named key or lab that is not mounted yet must not fall through to the section, or the ring lands on the wrong control and stops waiting.
  if (t.key) return one(`[data-setting-key="${CSS.escape(t.key)}"]`);
  if (t.lab) return one(`[data-lab="${CSS.escape(t.lab)}"]`);
  // A row not yet converted has no key: found by its label. A named block (a heading) or a section is the last resort.
  const rowLabel = t.row ?? t.title;
  const byLabel = rowLabel ? [...root.querySelectorAll<HTMLElement>('[data-setting-label]')].find((x) => x.dataset.settingLabel === rowLabel) : undefined;
  if (byLabel) return byLabel;
  if (t.block) {
    const h = [...root.querySelectorAll<HTMLElement>('section > h2, section > div > h2')].find((x) => x.textContent?.trim() === t.block);
    if (h) return h.closest('section');
  }
  if (t.section) return one(`[data-settings-section="${CSS.escape(t.section)}"]`);
  return null;
}

/** An Advanced fold opens itself when the target sits inside it: a named fold (legacy), or `true` for the page's own. */
export const useFoldWanted = (fold: string): boolean => useSettingReveal((s) => s.target !== null && (s.target.fold === fold || (s.target.fold === true && s.target.page === fold)));
/** A section a deep link names. */
export const useSectionWanted = (name: string): boolean => useSettingReveal((s) => s.target?.section === name);

/**
 * Settings page: when a target arrives for the page in front, wait (a frame at a time, up to `findWithinMs`) for its element (a row of
 * host settings appears once they load), scroll it to the middle and ring it. A whole page only scrolls to its top.
 */
export function useRevealOnPage(root: RefObject<HTMLElement | null>, scroller: RefObject<HTMLElement | null>, page: string | readonly string[]): void {
  const pageKey = typeof page === 'string' ? page : page.join('\0');
  const target = useSettingReveal((s) => {
    const wanted = s.target;
    if (!wanted) return null;
    return pageKey.split('\0').includes(wanted.page) ? wanted : null;
  });
  useEffect(() => {
    if (!target) return;
    if (target.isPage) { scroller.current?.scrollTo?.({ top: 0 }); useSettingReveal.getState().done(); return; }
    let frame = 0;
    const asked = focusAsk();
    const started = performance.now();
    const look = () => {
      const found = root.current ? findTarget(root.current, target) : null;
      // A card's More keeps its rows in the page while shut: it is not there until it opens.
      const el = found?.closest('[hidden]') ? null : found;
      if (!el) {
        const waited = performance.now() - started;
        // Not in view: it may sit behind the page's "More settings", whose rows are not drawn while shut. Open it and keep looking.
        if (waited >= SETTINGS_SEARCH.unfoldAfterMs) root.current?.querySelector<HTMLElement>('[data-advanced-toggle][aria-expanded="false"]')?.click();
        if (waited < SETTINGS_SEARCH.findWithinMs) frame = requestAnimationFrame(look);
        else useSettingReveal.getState().done();
        return;
      }
      const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
      el.scrollIntoView?.({ block: 'center', behavior: reduce ? 'auto' : 'smooth' });
      ring(el, el.tagName === 'SECTION' ? 'block' : 'row');
      // The control inside takes the keyboard, so Space or the arrows change the setting right away.
      focusRevealed(el, asked);
      useSettingReveal.getState().done();
    };
    frame = requestAnimationFrame(look);
    return () => cancelAnimationFrame(frame);
  }, [target, root, scroller]);
}

/** The control the person can change, not the reset button or the help mark that sit earlier in the row. */
export function focusRevealed(el: HTMLElement, asked?: FocusAsk): void {
  const selectors = ['[role=switch]', '[role=tab][aria-selected=true]', '[role=radio][aria-checked=true]', 'input:checked', 'input', 'button'];
  for (const sel of selectors) {
    for (const n of el.querySelectorAll<HTMLElement>(sel)) {
      if (n.closest('[data-testid="setting-reset"], [data-setting-help]')) continue;
      moveFocus(n, asked);
      return;
    }
  }
}

// One ring at a time, outliving the effect that set it (the target clears as soon as it is found).
let ringed: { el: HTMLElement; timer: ReturnType<typeof setTimeout> } | null = null;
function ring(el: HTMLElement, kind: 'row' | 'block'): void {
  if (ringed) { clearTimeout(ringed.timer); ringed.el.removeAttribute('data-setting-reveal'); }
  el.style.setProperty('--setting-reveal-ms', `${SETTINGS_SEARCH.highlightMs}ms`);
  el.setAttribute('data-setting-reveal', kind);
  ringed = { el, timer: setTimeout(() => { el.removeAttribute('data-setting-reveal'); ringed = null; }, SETTINGS_SEARCH.highlightMs) };
}
