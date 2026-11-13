import { RENDERER } from '#config';
import { useLayoutEffect, useRef, useState, type ReactNode } from 'react';

/**
 * ticket 1177 (motion rules, Disclosure): the body of a step or a fold opens and closes without snapping what sits below it.
 * A body up to `DISCLOSURE_MAX_PX` tall animates `grid-template-rows` 0fr -> 1fr (base, standard; exit, ease-exit) on a wrapper whose child is
 * `min-h-0 overflow-hidden`: the one allowed size animation. A taller body opens at once and fades in (quick), so a 600 px output never
 * sweeps the page. Reduced motion, and any environment without the Web Animations API (tests), open and close at once.
 * The height is read once per toggle (a layout read on a click, never per streamed token). Re-toggling mid-flight starts from where it is.
 * ticket 1194: folds use this too, so a fold body eases instead of popping. The kit must not import from chat, so it lives here.
 */
export const DISCLOSURE_MAX_PX = RENDERER.disclosureMaxPx;

const canAnimate = (): boolean =>
  typeof Element !== 'undefined' && typeof Element.prototype.getAnimations === 'function'
  && !(typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

export function Disclosure({ open, children }: { open: boolean; children: ReactNode }) {
  const [mounted, setMounted] = useState(open);
  const wrap = useRef<HTMLDivElement>(null);
  const inner = useRef<HTMLDivElement>(null);
  const first = useRef(true);
  /** Mounted already open (a loaded chat): no animation and no layout read. */
  const startOpen = useRef(open);
  const timer = useRef<number | undefined>(undefined);

  useLayoutEffect(() => {
    if (first.current) { first.current = false; return; }
    startOpen.current = false;
    window.clearTimeout(timer.current);
    if (open) {
      setMounted(true);
      return;
    }
    const el = wrap.current;
    if (!el || !canAnimate() || (inner.current?.scrollHeight ?? 0) > DISCLOSURE_MAX_PX) { setMounted(false); return; }
    el.dataset.state = 'closing';
    timer.current = window.setTimeout(() => setMounted(false), RENDERER.disclosureExitMs);
    return () => window.clearTimeout(timer.current);
  }, [open]);

  // Opening: the wrapper mounts collapsed, then (after one forced layout) expands. A tall body skips the animation and fades in.
  useLayoutEffect(() => {
    const el = wrap.current;
    if (!el || !open || !mounted || startOpen.current) return;
    if (!canAnimate()) { el.dataset.state = 'open'; el.dataset.instant = ''; return; }
    if ((inner.current?.scrollHeight ?? 0) > DISCLOSURE_MAX_PX) {
      el.dataset.state = 'open';
      el.dataset.instant = '';
      el.dataset.fade = '';
      return;
    }
    delete el.dataset.instant;
    delete el.dataset.fade;
    void el.offsetHeight;
    el.dataset.state = 'open';
  }, [open, mounted]);

  if (!mounted) return null;
  return (
    <div ref={wrap} data-disclosure data-state={startOpen.current ? 'open' : 'enter'} {...(startOpen.current ? { 'data-instant': '' } : {})}>
      <div ref={inner} className="min-h-0 overflow-hidden">{children}</div>
    </div>
  );
}
