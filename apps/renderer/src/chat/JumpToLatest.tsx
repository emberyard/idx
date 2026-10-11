import { RENDERER } from '#config';
import { ArrowDown } from 'lucide-react';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const nearBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight <= RENDERER.followLatestPx;

/**
 * Keeps the transcript pinned to the newest output while the reader is at the bottom. Scrolling up
 * stops following; `showJump` is then true while a turn runs or once something new lands below.
 * `content` (fixed length) changes whenever the transcript grows; `resetKey` (the session) starts at the bottom again.
 * `olderOnly` is true for a change that only prepended older history (scroll-up paging): nothing new is below,
 * so it never counts as unseen output.
 */
export function useFollowLatest(ref: RefObject<HTMLElement | null>, content: readonly unknown[], resetKey: unknown, working: boolean, olderOnly = false) {
  const following = useRef(true);
  /** scrollTop after the last scroll we saw or made: only a DECREASE is the reader scrolling up. */
  const lastTop = useRef(0);
  const observer = useRef<ResizeObserver | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(false);

  /** Programmatic scroll to the end; recorded so the scroll event it causes is not read as the reader. */
  const pin = useCallback((el: HTMLElement) => {
    el.scrollTop = el.scrollHeight;
    lastTop.current = el.scrollTop;
  }, []);
  /**
   * Pin on the next frame, once, however many commits land before it. Reading scrollHeight right after a
   * commit forces a synchronous layout; a burst of messages did that once per message. In a frame callback
   * the layout is the one the frame needs anyway.
   */
  const frame = useRef(0);
  const pinSoon = useCallback((el: HTMLElement) => {
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (following.current) pin(el);
    });
  }, [pin]);
  useEffect(() => () => { if (frame.current) cancelAnimationFrame(frame.current); frame.current = 0; }, []);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      const top = el.scrollTop;
      const scrolledUp = top < lastTop.current - 1;
      lastTop.current = top;
      if (nearBottom(el)) {
        following.current = true;
        setAtBottom(true);
        setUnseen(false);
        return;
      }
      // Content grew under us (a working row, a streamed line): not the reader, so stay pinned.
      if (following.current && !scrolledUp) { pin(el); return; }
      following.current = false;
      setAtBottom(false);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    // Any content-height change re-pins while following (the working row adds height without a new message).
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (following.current) pin(el);
    });
    observer.current = ro;
    if (ro) {
      ro.observe(el);
      for (const child of el.children) ro.observe(child);
    }
    return () => {
      el.removeEventListener('scroll', onScroll);
      ro?.disconnect();
      observer.current = null;
    };
  }, [ref, resetKey, pin]);

  useLayoutEffect(() => {
    following.current = true;
    setAtBottom(true);
    setUnseen(false);
  }, [resetKey]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Newly mounted children (the transcript after load) are watched for height changes too.
    if (observer.current) for (const child of el.children) observer.current.observe(child);
    if (following.current) pinSoon(el);
    else if (!olderOnly) setUnseen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `content` is a fixed-length dependency list
  }, [ref, resetKey, ...content]);

  const jump = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    pin(el);
    following.current = true;
    setAtBottom(true);
    setUnseen(false);
  }, [ref, pin]);

  return { showJump: !atBottom && (working || unseen), jump };
}

/** "↓ Latest": pinned to the bottom edge of the scroller without taking any room in the transcript. */
export function JumpToLatest({ onJump }: { onJump: () => void }) {
  return (
    <div className="pointer-events-none sticky bottom-0 h-0">
      <div className="absolute inset-x-0 bottom-3 flex justify-center">
        <button type="button" aria-label="Jump to latest" onClick={onJump}
          className="glass pointer-events-auto inline-flex h-control-xs animate-popup-in items-center gap-1 rounded-full border border-border px-2.5 text-xs font-medium text-foreground shadow-menu transition-quick hover:bg-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring [&_svg]:size-icon-sm">
          <ArrowDown aria-hidden />Latest
        </button>
      </div>
    </div>
  );
}
