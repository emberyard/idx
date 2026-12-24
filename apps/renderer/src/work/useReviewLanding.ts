import { type RefObject, useEffect, useRef } from 'react';
import { RENDERER } from '#config';
import { useReview } from './review';

/**
 * ticket 1903: a finished result opened from To review starts where reading starts: your last request at the top, its answer under it. Nothing moves when
 * the request is already on screen (a short answer). Once per open; after that the reader owns the scroll.
 */
export function useReviewLanding(scroller: RefObject<HTMLElement | null>, sessionId: string | null, ready: boolean): void {
  const nonce = useReview((s) => (s.landing !== null && s.landing.sessionId === sessionId ? s.landing.nonce : 0));
  const done = useRef(0);
  useEffect(() => {
    if (nonce === 0 || !ready || done.current === nonce) return undefined;
    // Two frames: the chat's own opening position (the bottom, or where it was left) is written first.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        done.current = nonce;
        const el = scroller.current;
        const asks = el?.querySelectorAll<HTMLElement>('[data-user-row]');
        const ask = asks?.[asks.length - 1];
        if (!el || !ask) return;
        const top = ask.getBoundingClientRect().top - el.getBoundingClientRect().top;
        if (top < 0) el.scrollTop += top - RENDERER.promptJumpMarginPx;
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [nonce, ready, scroller]);
}
