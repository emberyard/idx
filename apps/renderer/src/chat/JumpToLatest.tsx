import { keysFor, RENDERER } from '#config';
import { Tooltip } from '../ui/Tooltip';
import { ArrowDown } from 'lucide-react';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../ui';

const nearBottom = (el: HTMLElement) => el.scrollHeight - el.scrollTop - el.clientHeight <= RENDERER.followLatestPx;

/**
 * Keeps the transcript pinned to the newest output while the reader is at the bottom. Scrolling up
 * stops following; `showJump` is then true while a turn runs or once something new lands below.
 * `content` (fixed length) changes whenever the transcript grows; `resetKey` (the session) starts at the bottom again.
 * `olderOnly` is true for a change that only prepended older history (scroll-up paging): nothing new is below,
 * so it never counts as unseen output.
 */
/**
 * Polish A: where each chat was left. `get(key)` = px from the bottom (null = at the bottom, following); `set` is called
 * as the reader scrolls. `ready` = the chat's first page is in, so a saved position can be applied once.
 */
export interface ScrollMemory { get(key: string): number | null; set(key: string, fromBottom: number | null): void }

export function useFollowLatest(ref: RefObject<HTMLElement | null>, content: readonly unknown[], resetKey: unknown, working: boolean, olderOnly = false,
  memory?: { store: ScrollMemory; ready: boolean }) {
  const following = useRef(true);
  /** A saved position waiting for the chat's first page (applied once, then the reader owns the scroll). */
  const restoreTo = useRef<number | null>(null);
  const memRef = useRef(memory);
  memRef.current = memory;
  /** The chat in front now (a scroll event can arrive after a switch, before this hook's listener is rebound). */
  const keyRef = useRef(resetKey);
  /** scrollTop after the last scroll we saw or made: only a DECREASE is the reader scrolling up. */
  const lastTop = useRef(0);
  /** scrollHeight beside lastTop, so a drop in both is a row leaving above, not the reader scrolling up. */
  const lastHeight = useRef(0);
  const observer = useRef<ResizeObserver | null>(null);
  const [atBottom, setAtBottom] = useState(true);
  const [unseen, setUnseen] = useState(false);

  /** Programmatic scroll to the end; recorded so the scroll event it causes is not read as the reader. */
  const pinning = useRef(false);
  const pin = useCallback((el: HTMLElement) => {
    pinning.current = true;
    const height = el.scrollHeight;
    el.scrollTop = height;
    lastTop.current = el.scrollTop;
    lastHeight.current = height;
    pinning.current = false;
  }, []);
  /**
   * While a turn is streaming, pin once on the next frame. Reading scrollHeight on the commit forced a
   * layout per token. Once the turn is idle, pin before paint: the "not saving this chat" note is appended
   * after the result, and waiting a frame left that note below the fold on the paint the check sampled.
   */
  const frame = useRef(0);
  const workingRef = useRef(working);
  workingRef.current = working;
  /**
   * A streaming frame pins in the animation callback, which runs before style and layout. A row that
   * finishes laying out after that read (a gap, a line, the live steps) is still short of the bottom on
   * the paint. The probe's size flips every frame so its observer runs after layout and pins again.
   */
  const probeRef = useRef<HTMLElement | null>(null);
  const loop = useRef(0);
  const stopLoop = useCallback(() => { if (loop.current) cancelAnimationFrame(loop.current); loop.current = 0; }, []);
  const followFrame = useCallback((el: HTMLElement) => {
    if (loop.current) return;
    const step = () => {
      loop.current = 0;
      if (!following.current || !workingRef.current) return;
      pin(el);
      const probe = probeRef.current;
      if (probe) {
        const arm = probe.dataset.arm === '1' ? '0' : '1';
        probe.dataset.arm = arm;
        probe.style.blockSize = `${arm}px`;
      }
      loop.current = requestAnimationFrame(step);
    };
    loop.current = requestAnimationFrame(step);
  }, [pin]);
  const pinSoon = useCallback((el: HTMLElement) => {
    if (!workingRef.current) {
      stopLoop();
      if (frame.current) cancelAnimationFrame(frame.current);
      frame.current = 0;
      if (following.current) pin(el);
      return;
    }
    followFrame(el);
  }, [pin, followFrame, stopLoop]);
  useEffect(() => () => { stopLoop(); if (frame.current) cancelAnimationFrame(frame.current); frame.current = 0; }, [stopLoop]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const onScroll = () => {
      // The assignment in `pin` fires this before lastTop is the only record. That event is not the reader.
      if (pinning.current) return;
      const top = el.scrollTop;
      const height = el.scrollHeight;
      const scrolledUp = top < lastTop.current - 1;
      // Rows above the fold leaving (the window sliding forward) pull scrollTop down with the height.
      // That is not the reader. A reader scroll leaves the height where it was and opens a gap.
      const pulledByLayout = scrolledUp && lastHeight.current - height > 1 && lastTop.current - top <= lastHeight.current - height + 2;
      lastTop.current = top;
      lastHeight.current = height;
      const mem = memRef.current;
      const key = keyRef.current;
      if (mem && typeof key === 'string' && restoreTo.current === null) {
        mem.store.set(key, nearBottom(el) ? null : height - el.clientHeight - top);
      }
      if (following.current && (pulledByLayout || !scrolledUp)) { pin(el); setAtBottom(true); setUnseen(false); return; }
      if (scrolledUp) { following.current = false; setAtBottom(false); captureSoon(); return; }
      if (nearBottom(el)) {
        following.current = true;
        setAtBottom(true);
        setUnseen(false);
        return;
      }
      following.current = false;
      setAtBottom(false);
      captureSoon();
    };
    /**
     * Polish A: the row the reader is looking at (first row crossing the top edge) and where it sits. When the column
     * changes width (sidebar or panel dragged, opened, closed) the text re-wraps and every row's height changes; the
     * scroll is corrected so that row stays put instead of the reading position drifting away.
     */
    let anchor: { node: Element; top: number } | null = null;
    let anchorFrame = 0;
    const capture = () => {
      anchorFrame = 0;
      const log = el.querySelector('[role=log]');
      if (!log) { anchor = null; return; }
      const top0 = el.getBoundingClientRect().top;
      anchor = null;
      for (const row of log.children) {
        const r = row.getBoundingClientRect();
        if (r.height > 0 && r.bottom > top0 + 1) { anchor = { node: row, top: r.top - top0 }; break; }
      }
    };
    const captureSoon = () => { if (!anchorFrame) anchorFrame = requestAnimationFrame(capture); };
    el.addEventListener('scroll', onScroll, { passive: true });
    // Off the transcript: flipping its block size must not change the chat's scroll height.
    const probe = document.createElement('div');
    probe.dataset.pinProbe = '';
    probe.style.position = 'fixed';
    probe.style.pointerEvents = 'none';
    probe.style.inlineSize = '0';
    probe.style.overflow = 'hidden';
    document.body.appendChild(probe);
    probeRef.current = probe;
    const late = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (following.current) pin(el); });
    late?.observe(probe);
    let width = el.clientWidth;
    // Any content-height change re-pins while following (the working row adds height without a new message).
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (following.current) { pin(el); return; }
      const w = el.clientWidth;
      if (w === width) return;
      width = w;
      if (!anchor || !anchor.node.isConnected) return;
      const delta = anchor.node.getBoundingClientRect().top - el.getBoundingClientRect().top - anchor.top;
      if (Math.abs(delta) >= 1) { el.scrollTop += delta; lastTop.current = el.scrollTop; }
    });
    observer.current = ro;
    if (ro) {
      ro.observe(el);
      for (const child of el.children) ro.observe(child);
    }
    return () => {
      el.removeEventListener('scroll', onScroll);
      if (anchorFrame) cancelAnimationFrame(anchorFrame);
      ro?.disconnect();
      observer.current = null;
      late?.disconnect();
      probe.remove();
      if (probeRef.current === probe) probeRef.current = null;
      stopLoop();
    };
  }, [ref, resetKey, pin, stopLoop]);

  useLayoutEffect(() => {
    keyRef.current = resetKey;
    const saved = memRef.current && typeof resetKey === 'string' ? memRef.current.store.get(resetKey) : null;
    restoreTo.current = saved;
    following.current = saved === null;
    setAtBottom(saved === null);
    setUnseen(false);
  }, [resetKey]);

  useLayoutEffect(() => {
    const el = ref.current;
    if (!el) return;
    // Newly mounted children (the transcript after load) are watched for height changes too.
    if (observer.current) for (const child of el.children) observer.current.observe(child);
    // Polish A: put the reader back where they left this chat, once its first page is laid out.
    if (restoreTo.current !== null) {
      if (!memRef.current?.ready) return;
      const fromBottom = restoreTo.current;
      restoreTo.current = null;
      el.scrollTop = Math.max(0, el.scrollHeight - el.clientHeight - fromBottom);
      lastTop.current = el.scrollTop;
      if (nearBottom(el)) { following.current = true; setAtBottom(true); }
      return;
    }
    if (following.current) pinSoon(el);
    else if (!olderOnly) setUnseen(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `content` is a fixed-length dependency list
  }, [ref, resetKey, ...content]);

  // The live line under the turn is not a message. It leaves when the turn goes idle, and that gap
  // change has to pin too, before paint, while the reader is still at the bottom.
  useLayoutEffect(() => {
    const el = ref.current;
    if (!el || !following.current || restoreTo.current !== null) return;
    pinSoon(el);
  }, [ref, working, pinSoon]);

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
        <Tooltip label="Jump to latest" keys={keysFor('transcript.jumpLatest')}><Button variant="secondary" size="sm" aria-label="Jump to latest" onClick={onJump} className="pointer-events-auto animate-popup-in shadow-menu">
          <ArrowDown aria-hidden />Latest
        </Button></Tooltip>
      </div>
    </div>
  );
}
