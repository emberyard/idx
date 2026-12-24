import { RENDERER } from '#config';

/**
 * Ticket 356: where to scroll to walk your own prompts. `tops` are the user rows' distances from the top edge of the transcript
 * (negative = scrolled past), in order. Returns the index to go to, or null when there is none in that direction.
 */
export function pickPrompt(tops: readonly number[], dir: -1 | 1, margin: number = RENDERER.promptJumpMarginPx): number | null {
  if (dir === -1) {
    for (let i = tops.length - 1; i >= 0; i--) if (tops[i]! < margin - 1) return i;
    return null;
  }
  for (let i = 0; i < tops.length; i++) if (tops[i]! > margin + 1) return i;
  return null;
}

/** Scrolls `scroller` to the previous / next prompt of the user among the rows mounted. Returns where it went: 'prompt', 'edge' (nothing further: top or bottom) or 'none'. */
export function jumpPrompt(scroller: HTMLElement, dir: -1 | 1): 'prompt' | 'top' | 'bottom' {
  const base = scroller.getBoundingClientRect().top;
  const rows = [...scroller.querySelectorAll<HTMLElement>('[data-user-row]')];
  const at = pickPrompt(rows.map((r) => r.getBoundingClientRect().top - base), dir);
  if (at === null) {
    if (dir === -1) { scroller.scrollTop = 0; return 'top'; }
    scroller.scrollTop = scroller.scrollHeight;
    // ticket 1975: on an old part of a long chat its end only asks for the next rows.
    return scroller.dataset.moreBelow === '1' ? 'prompt' : 'bottom';
  }
  scroller.scrollTop += rows[at]!.getBoundingClientRect().top - base - RENDERER.promptJumpMarginPx;
  return 'prompt';
}
