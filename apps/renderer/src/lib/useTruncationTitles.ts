import { useEffect } from 'react';

/**
 * ticket 172: any text the layout cuts with an ellipsis can be read in full on hover. One delegated listener gives a
 * cut-off `truncate` / `text-overflow: ellipsis` box a native `title` of its own text (only when it has none and no
 * ancestor has one), so an ad-hoc `truncate` span never hides text with no way to read it.
 */
export function titleIfTruncated(el: Element | null): boolean {
  for (let e: Element | null = el; e && e !== document.body; e = e.parentElement) {
    if (!(e instanceof HTMLElement) || e.title || e.parentElement?.closest('[title]')) continue;
    if (e.scrollWidth > e.clientWidth + 1 && getComputedStyle(e).textOverflow === 'ellipsis') {
      const text = e.textContent?.trim();
      if (text) { e.title = text; return true; }
    }
  }
  return false;
}

export function useTruncationTitles(): void {
  useEffect(() => {
    const over = (ev: PointerEvent) => { titleIfTruncated(ev.target instanceof Element ? ev.target : null); };
    document.addEventListener('pointerover', over, true);
    return () => document.removeEventListener('pointerover', over, true);
  }, []);
}
