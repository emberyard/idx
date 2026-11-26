import { type RefObject, useCallback, useEffect } from 'react';
import { createSwipeTracker, type SwipeTracker } from '../lib/swipeTracker';
import { placeIsOpenable, stepTarget } from '../store/chatHistory';
import { useActions, useIdx, useIdxStore } from '../store/context';

/** Text fields, selects and contenteditables, including the terminal's hidden textarea. */
const isTyping = (el: Element | null): boolean =>
  el instanceof HTMLElement && (el.isContentEditable || el.matches('input, textarea, select'));

/** ticket 697: can Back / Forward go anywhere now? Drives the header buttons (dimmed when not). */
export function useHistoryAvailability(): { back: boolean; forward: boolean } {
  const back = useIdx((s) => stepTarget(s.chatHistory, -1, (p) => placeIsOpenable(s, p)) !== null);
  const forward = useIdx((s) => stepTarget(s.chatHistory, 1, (p) => placeIsOpenable(s, p)) !== null);
  return { back, forward };
}

/**
 * ticket 697: one way to step Back / Forward, for the keys, the swipe and the header buttons. Whoever was typing keeps typing:
 * when a text field had focus, the message box of the chat that comes up takes it, so the caret never ends up nowhere.
 */
export function useHistoryStep(): (dir: -1 | 1) => boolean {
  const actions = useActions();
  return useCallback((dir) => {
    const typing = isTyping(document.activeElement);
    const moved = actions.historyStep(dir);
    if (moved && typing) actions.focusComposer();
    return moved;
  }, [actions]);
}

/**
 * ticket 1499: one gesture tracker per window (its store), not per chat area. A swipe that goes Forward opens another chat, and the chat
 * view is mounted afresh for it (keyed by chat); with a tracker per mount the rest of the SAME gesture reached a new tracker and went
 * Forward a second time (live:history: a swipe left from alpha one landed on beta, two steps on).
 */
const trackers = new WeakMap<object, SwipeTracker>();
function gestureTrackerFor(store: object): SwipeTracker {
  let t = trackers.get(store);
  if (!t) { t = createSwipeTracker(); trackers.set(store, t); }
  return t;
}

/**
 * ticket 697: a two-finger sideways swipe on the chat area goes Back (swipe right) or Forward (swipe left), like a browser. It
 * stays out of the way of anything that scrolls sideways under the fingers (a wide code block or table) and of pinch-zoom.
 */
export function useSwipeHistory(area: RefObject<HTMLElement | null>): void {
  const step = useHistoryStep();
  const store = useIdxStore();
  useEffect(() => {
    const el = area.current;
    if (!el) return;
    const tracker = gestureTrackerFor(store);
    const scrollsSideways = (from: EventTarget | null, dx: number): boolean => {
      for (let n = from instanceof Element ? from : null; n && n !== el; n = n.parentElement) {
        if (!(n instanceof HTMLElement) || n.scrollWidth <= n.clientWidth + 1) continue;
        if (!/^(auto|scroll)$/.test(getComputedStyle(n).overflowX)) continue;
        if (dx < 0 ? n.scrollLeft > 0 : n.scrollLeft + n.clientWidth < n.scrollWidth - 1) return true;
      }
      return false;
    };
    const onWheel = (e: WheelEvent) => {
      if (e.ctrlKey || e.metaKey || store.getState().view !== 'chat') return;
      // ticket 715: pure up/down events are fed too: they keep the gesture alive and count as scroll intent (see swipeTracker).
      if (e.deltaX !== 0 && scrollsSideways(e.target, e.deltaX)) { tracker.claim(e.timeStamp); return; }
      const dir = tracker.feed(e.deltaX, e.deltaY, e.timeStamp);
      if (dir !== null) step(dir);
    };
    el.addEventListener('wheel', onWheel, { passive: true });
    return () => el.removeEventListener('wheel', onWheel);
  }, [area, step, store]);
}
