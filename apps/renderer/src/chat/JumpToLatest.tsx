import { RENDERER } from '#config';
import { ArrowDown } from 'lucide-react';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';

const nearBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight <= RENDERER.followLatestPx;

/**
 * Keeps the transcript pinned to the newest output while the reader is at the bottom. Scrolling up
 * stops following; `showJump` is then true while a turn runs or once something new lands below.
 * `content` (fixed length) changes whenever the transcript grows; `resetKey` (the session) starts at the bottom again.
 */
export function useFollowLatest(ref: RefObject<HTMLElement | null>, content: readonly unknown[], resetKey: unknown, working: boolean) {
  const following = useRef(true);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(false);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      const bottom = nearBottom(el);
      following.current = bottom;
      setAtBottom(bottom);
      if (bottom) setUnseen(false);
    };
    el.addEventListener('scroll', onScroll, { passive: true });
    return () => el.removeEventListener('scroll', onScroll);
  }, [ref, resetKey]);

  useLayoutEffect(() => {
    following.current = true;
    setAtBottom(true);
    setUnseen(false);
  }, [resetKey]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (following.current) el.scrollTop = el.scrollHeight;
    else setUnseen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `content` is a fixed-length dependency list
  }, [ref, resetKey, ...content]);

  const jump = useCallback(() => {
    const el = ref.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
    following.current = true;
    setAtBottom(true);
    setUnseen(false);
  }, [ref]);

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
