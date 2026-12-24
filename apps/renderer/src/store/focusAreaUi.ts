import { FOCUS_KEYS } from '#config';
import { toast } from '../ui/Toast';
import { type FocusAsk, moveFocus } from '../ui/focusPolicy';

/**
 * ticket 633: the DOM side of "⌘W / ⌘T act only in the focused area". After a close, focus moves to the neighbour item in the same
 * area (the panel's selected tab, its terminal input, or the selected project tab), never to the composer or <body>.
 */
const AREA_TARGET: Record<'panel' | 'strip', string[]> = {
  // A terminal tab takes its input; a Browser tab its tab button.
  panel: [
    '[data-close-pane="panel"] [role="tabpanel"] [role="tabpanel"]:not([hidden]) textarea',
    // Pane groups: the Terminal group's own tab panels.
    '[data-close-pane="panel"] [id^="terminal-panel-"]:not([hidden]) textarea',
    '[data-close-pane="panel"] [data-browser-tab] [role="tab"][aria-selected="true"]',
    '[data-close-pane="panel"] [role="tabpanel"] [role="tab"][aria-selected="true"]:not([data-files-view])',
  ],
  strip: ['[data-close-pane="strip"] [role="tab"][aria-selected="true"]', '[data-close-pane="strip"] [role="tab"]'],
};

/** The tab in front of the panel (of group `kind`): the one a ⌘W is about to close. */
export function frontPanelTab(kind?: string | null): HTMLElement | null {
  const scope = kind ? `[data-close-pane="panel"] [data-pane="${CSS.escape(kind)}"]` : '[data-close-pane="panel"]';
  return document.querySelector<HTMLElement>(`${scope} [role="tab"][aria-selected="true"]:not([data-files-view])`);
}

/**
 * `kind`: the panel group the closed tab was in; focus goes to that group's next tab, never into another group. `gone`: the tab being closed. A
 * Browser tab leaves the page only when main says so, and focusing it before that drops focus when it goes (ticket 1882): wait for it to leave.
 */
export function focusAreaItem(area: 'panel' | 'strip', kind: string | null | undefined, asked: FocusAsk, gone?: Element | null, frames: number = FOCUS_KEYS.newItemFrames): void {
  const scope = area === 'panel' && kind ? (q: string) => q.replace('[data-close-pane="panel"]', `[data-close-pane="panel"] [data-pane="${CSS.escape(kind)}"]`) : (q: string) => q;
  // Two frames: the closed tab's view unmounts and the next one renders (and a closed project's composer may ask for focus) first.
  requestAnimationFrame(() => requestAnimationFrame(() => {
    if (typeof document === 'undefined') return;
    if (gone?.isConnected && frames > 0) { focusAreaItem(area, kind, asked, gone, frames - 1); return; }
    for (const q of AREA_TARGET[area]) {
      const el = document.querySelector<HTMLElement>(scope(q));
      if (el) { moveFocus(el, asked); return; }
    }
  }));
}

/**
 * A panel group closed by its key while other groups stay: focus moves to the panel itself (not into another group, not the message box), so the
 * group keeps the key and the next ⌘W there says "Nothing to close". Done before the group leaves the page, so focus is never lost on the way.
 */
export function holdPanelFocus(): boolean {
  const el = document.querySelector<HTMLElement>('[data-close-pane="panel"] [data-pane-workspace][data-focused]');
  if (!el) return false;
  el.focus({ preventScroll: true });
  return document.activeElement === el;
}

/** The quiet, non-blocking note for a key that had nothing to act on in its area. */
export function noteNothing(what: 'close' | 'open'): void {
  toast({ title: what === 'close' ? FOCUS_KEYS.nothingToClose : FOCUS_KEYS.nothingToOpen, tone: 'neutral', durationMs: FOCUS_KEYS.noteMs });
}

/**
 * ⌘T in the terminal area: the new terminal takes focus as soon as its input is on the page. The tab it replaces in front is taken off the page,
 * which would otherwise drop focus and send it to the message box (the next ⌘T would then make a chat, not a terminal).
 */
export function focusNewTerminal(id: string, asked: FocusAsk, frames: number = FOCUS_KEYS.newItemFrames): void {
  const el = document.querySelector<HTMLElement>(`[data-close-pane="panel"] #terminal-panel-${CSS.escape(id)} textarea`);
  if (el) { moveFocus(el, asked); return; }
  if (frames > 0) requestAnimationFrame(() => focusNewTerminal(id, asked, frames - 1));
}
