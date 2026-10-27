import { FOCUS_KEYS } from '#config';
import { toast } from '../ui/Toast';

/**
 * ticket 633: the DOM side of "⌘W / ⌘T act only in the focused area". After a close, focus moves to the neighbour item in the same
 * area (the panel's selected tab, its terminal input, or the selected project tab), never to the composer or <body>.
 */
const AREA_TARGET: Record<'panel' | 'strip', string[]> = {
  // A terminal tab takes its input; a Browser tab its tab button.
  panel: [
    '[data-close-pane="panel"] [role="tabpanel"] [role="tabpanel"]:not([hidden]) textarea',
    '[data-close-pane="panel"] [data-browser-tab] [role="tab"][aria-selected="true"]',
    '[data-close-pane="panel"] [role="tabpanel"] [role="tab"][aria-selected="true"]',
  ],
  strip: ['[data-close-pane="strip"] [role="tab"][aria-selected="true"]', '[data-close-pane="strip"] [role="tab"]'],
};

export function focusAreaItem(area: 'panel' | 'strip'): void {
  // Two frames: the closed tab's view unmounts and the next one renders (and a closed project's composer may ask for focus) first.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    for (const q of AREA_TARGET[area]) {
      const el = document.querySelector<HTMLElement>(q);
      if (el) { el.focus({ preventScroll: true }); return; }
    }
  }));
}

/** The quiet, non-blocking note for a key that had nothing to act on in its area. */
export function noteNothing(what: 'close' | 'open'): void {
  toast({ title: what === 'close' ? FOCUS_KEYS.nothingToClose : FOCUS_KEYS.nothingToOpen, tone: 'neutral', durationMs: FOCUS_KEYS.noteMs });
}
