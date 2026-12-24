import { BROWSER } from '#config';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import type { Bounds, BrowserSnapshot } from '../host/preload';
import { overlayCovers, useOverlayStore } from '../ui';

export const rectToBounds = (r: DOMRect): Bounds => ({ x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) });

interface Still { shot: BrowserSnapshot; at: number }
/** A part of the still, placed in the host box (CSS px). */
interface PlacedPart { src: string; left: number; top: number; width: number; height: number; part: 'page' | 'devtools' }

/** Something floats above the app that could cover the host: a registered overlay, a portal on <body>, a toast card. */
function anyCandidate(host: Element): boolean {
  if (useOverlayStore.getState().areas.size > 0) return true;
  const doc = host.ownerDocument;
  // The transcript's scroll probe lives on <body> for as long as a chat is open and covers nothing: counting it kept a frame loop running.
  for (const el of doc.body.children) if (!el.contains(host) && el.tagName !== 'SCRIPT' && el.tagName !== 'STYLE' && !el.hasAttribute('data-pin-probe')) return true;
  return doc.querySelector('[data-toast-region] > *') !== null;
}

/**
 * ticket 556: is HTML covering the host right now? Watches only while something floats above the app (portals on <body>,
 * registered overlays, toasts), measuring once per frame then, so a menu that moves or grows is followed.
 */
function useCovered(ref: React.RefObject<HTMLElement | null>): boolean {
  const [covered, setCovered] = useState(false);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    let frame = 0;
    const tick = () => {
      frame = 0;
      setCovered(overlayCovers(host));
      if (anyCandidate(host)) frame = requestAnimationFrame(tick);
    };
    const kick = () => { if (!frame) { setCovered(overlayCovers(host)); if (anyCandidate(host)) frame = requestAnimationFrame(tick); } };
    const mo = new MutationObserver(kick);
    mo.observe(host.ownerDocument.body, { childList: true });
    for (const r of host.ownerDocument.querySelectorAll('[data-toast-region]')) mo.observe(r, { childList: true });
    const unsub = useOverlayStore.subscribe((s, prev) => { if (s.areas !== prev.areas) kick(); });
    kick();
    return () => { mo.disconnect(); unsub(); if (frame) cancelAnimationFrame(frame); };
  }, [ref]);
  return covered;
}

/**
 * A placeholder box whose screen rect the native WebContentsView tracks. Native views draw above all HTML, so the
 * page is placed only while this box is mounted, has a size, is rendered (not display:none) and the window is visible;
 * otherwise it is hidden (v0.1.6: a page left over Home after "New chat"). `place(null)` hides.
 *
 * ticket 556: an overlay (menu, dialog, ⌘K, tooltip, toast) hides the page only when it really covers this box; then a
 * still of the page (`snapshot`) stands in at the same place and size, and the live page is back the moment it closes.
 * The still is taken on the press or shortcut that opens the overlay, so it is ready when the overlay appears.
 */
export function NativeViewHost({ place, snapshot, layoutKey = '' }: { place: (bounds: Bounds | null) => void; snapshot?: () => Promise<BrowserSnapshot | null>; /** Changes when chrome around the host changes size (the device toolbar). Re-measures in the same commit, before a later frame can place the page in the old box. */ layoutKey?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  // The first `place` is kept for this host's life: callers key the host by what it places, so a cleanup always
  // hides the placement this host made, never a newer one.
  const placeRef = useRef(place);
  const snapRef = useRef(snapshot);
  snapRef.current = snapshot;
  const covered = useCovered(ref);
  const cache = useRef<Still | null>(null);
  /** The still being taken now (a press asked for it; the overlay it opens waits for it instead of taking another). */
  const pending = useRef<{ p: Promise<BrowserSnapshot | null>; at: number } | null>(null);
  const lastAsk = useRef(0);
  const [still, setStill] = useState<PlacedPart[] | null>(null);
  const [failed, setFailed] = useState(false);

  // The page is hidden when covered, as soon as a still is up (or there is no way to get one, or getting it failed):
  // until then the live page stays, so the still is always of the page as it is on screen.
  const hidden = covered && (!snapshot || still !== null || failed);

  // Covered: show a fresh-enough still at once, else take one (the live page stays up meanwhile) and then swap.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!covered || !el) return;
    const put = (s: Still | null) => {
      const h = el.getBoundingClientRect();
      if (!s) { setStill(null); return; }
      const parts = [{ ...s.shot.page, part: 'page' as const }, ...(s.shot.devtools ? [{ ...s.shot.devtools, part: 'devtools' as const }] : [])];
      setStill(parts.map((p) => ({ src: p.src, part: p.part, left: p.rect.x - h.left, top: p.rect.y - h.top, width: p.rect.width, height: p.rect.height })));
    };
    const c = cache.current;
    if (c && Date.now() - c.at <= BROWSER.snapshotFreshMs) { put(c); return; }
    const take = snapRef.current;
    if (!take) return;
    setStill(null); // a still left from the last overlay is not this moment's page
    let gone = false;
    const inFlight = pending.current && Date.now() - pending.current.at <= BROWSER.snapshotFreshMs ? pending.current.p : null;
    void (inFlight ?? take()).then((shot) => {
      if (gone) return;
      if (!shot) { setFailed(true); return; }
      const s = { shot, at: Date.now() };
      cache.current = s;
      put(s);
    }).catch(() => { if (!gone) setFailed(true); });
    return () => { gone = true; };
  }, [covered]);

  // Uncovered: the still lingers a moment under the live page, then goes (and so does the cached one: the page moves on).
  useEffect(() => {
    if (covered) return;
    cache.current = null;
    setFailed(false);
    const t = window.setTimeout(() => setStill(null), BROWSER.snapshotLingerMs);
    return () => window.clearTimeout(t);
  }, [covered]);

  // Take the still on the press / shortcut that is about to open something (before it appears).
  useEffect(() => {
    if (hidden) return;
    const ask = (e: Event) => {
      const take = snapRef.current;
      if (!take) return;
      if (e instanceof KeyboardEvent && !(e.metaKey || e.ctrlKey || e.key === 'ContextMenu' || (e.shiftKey && e.key === 'F10'))) return;
      const now = Date.now();
      if (now - lastAsk.current < BROWSER.snapshotPrefetchGapMs) return;
      lastAsk.current = now;
      const p = take();
      const mine = { p, at: now };
      pending.current = mine;
      void p.then((shot) => {
        if (pending.current === mine) pending.current = null;
        if (shot) cache.current = { shot, at: now };
      }).catch(() => { if (pending.current === mine) pending.current = null; });
    };
    window.addEventListener('pointerdown', ask, true);
    window.addEventListener('contextmenu', ask, true);
    window.addEventListener('keydown', ask, true);
    return () => {
      window.removeEventListener('pointerdown', ask, true);
      window.removeEventListener('contextmenu', ask, true);
      window.removeEventListener('keydown', ask, true);
    };
  }, [hidden]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Covered: the view stays hidden (the previous run's cleanup already hid it).
    if (hidden) return;
    let shown = false;
    let frame = 0;
    /** The box last handed to `place` ("x,y,w,h"), so a frame that finds it unchanged sends nothing. */
    let placed = '';
    /** Frames the box has held still, and frames watched, in the settle run now going (0 = none). */
    let still = 0;
    let watched = 0;
    const sync = (fromLayoutFrame = false, resend = true): boolean => {
      const r = el.getBoundingClientRect();
      const sized = r.width >= 1 && r.height >= 1;
      const visible = el.isConnected && document.visibilityState !== 'hidden'
        && (typeof el.checkVisibility !== 'function' || el.checkVisibility())
        && sized;
      if (visible) {
        const b = rectToBounds(r);
        const key = `${b.x},${b.y},${b.width},${b.height}`;
        const moved = key !== placed;
        if (moved || resend) placeRef.current(b);
        placed = key;
        shown = true;
        useOverlayStore.getState().setNativeLeft(r.left);
        return moved;
      }
      if (shown) {
        placeRef.current(null);
        shown = false;
        placed = '';
        useOverlayStore.getState().setNativeLeft(null);
        return true;
      }
      if (el.isConnected && !sized && !fromLayoutFrame && !frame) {
        // A hidden window often never delivers ResizeObserver entries, and this effect can run before layout.
        // One frame later the box has its size, or it is actually empty (a collapsed panel) and stays hidden.
        frame = requestAnimationFrame(() => { frame = 0; sync(true); });
      }
      return false;
    };
    // ticket 1331: a pane can move without changing size (the column beside it opens or closes, a slide by transform ends, the window's
    // zoom lands a moment after the layout that asked for it). No size changed, so no ResizeObserver entry came and the page stayed where
    // the pane had been: drawn to one side with an empty strip, until the pane was nudged. Each thing that can move the pane now starts a
    // short watch: the box is read on every frame and the page follows it, until the box has held still.
    const watch = () => {
      still = 0;
      if (watched > 0) return; // a run is going: it starts counting again
      watched = 1;
      const tick = () => {
        frame = 0;
        const moved = sync(true, false);
        still = moved ? 0 : still + 1;
        watched += 1;
        if (still >= BROWSER.placeSettleFrames || watched > BROWSER.placeSettleMaxFrames) {
          watched = 0;
          // Main keeps the box in the window's own units: once more at rest, so a zoom that landed in between is applied to it.
          sync(true);
          return;
        }
        frame = requestAnimationFrame(tick);
      };
      if (frame) cancelAnimationFrame(frame);
      frame = requestAnimationFrame(tick);
    };
    const change = () => { sync(); watch(); };
    change();
    const ro = new ResizeObserver(change);
    // The box and everything it sits in: when the chat, Details or another pane takes or gives room, one of these changes size.
    for (let n: Element | null = el; n && n !== document.documentElement; n = n.parentElement) ro.observe(n);
    // A slide or a fade moves the box by transform: follow it while it runs and land where it ends.
    const onMotion = (e: Event) => { if (e.target instanceof Node && e.target.contains(el)) watch(); };
    const MOTION = ['transitionrun', 'transitionend', 'transitioncancel', 'animationstart', 'animationend', 'animationcancel'] as const;
    for (const t of MOTION) document.addEventListener(t, onMotion, true);
    window.addEventListener('resize', change);
    document.addEventListener('visibilitychange', change);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      ro.disconnect();
      for (const t of MOTION) document.removeEventListener(t, onMotion, true);
      window.removeEventListener('resize', change);
      document.removeEventListener('visibilitychange', change);
      placeRef.current(null);
      useOverlayStore.getState().setNativeLeft(null);
    };
  }, [hidden, layoutKey]);

  return (
    <div ref={ref} data-testid="native-view-host" data-native={hidden ? (still ? 'still' : 'hidden') : 'live'} className="relative min-h-0 flex-1 overflow-hidden bg-well">
      {still?.map((p) => (
        <img key={p.part} data-testid="native-view-still" data-part={p.part} src={p.src} alt="" aria-hidden draggable={false}
          className="pointer-events-none absolute max-w-none select-none"
          style={{ left: p.left, top: p.top, width: p.width, height: p.height }} />
      ))}
    </div>
  );
}
