import { PHONE_WEB } from '@idx/protocol/config-phone-web';

const K = PHONE_WEB.keyboard;

/** What the browser reports about the screen: the layout height, the visible height (visualViewport), its zoom, and whether a text field has focus. */
export interface ViewportFacts { innerHeight: number; visibleHeight: number; scale: number; editing: boolean }

/**
 * IDX-1592 area 1: is the on-screen keyboard up? The visible height is much shorter than the layout height, nothing is pinch-zoomed
 * and a text field has focus. Pure so the phone web app and its tests share the one rule.
 */
export function keyboardOpen(f: ViewportFacts): boolean {
  return f.editing && f.scale <= K.maxScale && f.innerHeight - f.visibleHeight >= K.minShrinkPx;
}
