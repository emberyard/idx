import { JUMP_LATEST, keysFor, RENDERER } from '#config';
import { Tooltip } from '../ui/Tooltip';
import { ArrowDown } from 'lucide-react';
import { type RefObject, useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Button } from '../ui';
import { createPinWriter } from './pinWriter';
import { slide, slideOffset, slideY, windowResizing } from '../lib/flip';

/** ticket 1975: the thread shows an old part of a long chat (it says so on its scroller): its end is not the chat's end. */
const moreBelow = (el: HTMLElement) => el.dataset.moreBelow === '1';
const nearBottom = (el: HTMLElement) => !moreBelow(el) && el.scrollHeight - el.scrollTop - el.clientHeight <= RENDERER.followLatestPx;
const logs = (el: HTMLElement) => el.querySelectorAll<HTMLElement>('[role=log]');
/** ticket 2016: where the last few rows sit on screen (layout only, a running slide taken off), newest first. */
type Mark = readonly { row: Element; top: number }[];
const layoutTop = (row: Element) => row.getBoundingClientRect().top - slideY(row.closest('[role=log]'));
const markRows = (el: HTMLElement): Mark => Array.from(logs(el)[0]?.children ?? []).slice(-6).reverse()
  .filter((row) => row.getBoundingClientRect().height > 0).map((row) => ({ row, top: layoutTop(row) }));
/** How far up the words really went since the mark: the newest row that is still there says so (rows may have left with the same change). */
const movedSince = (mark: Mark): number => {
  const kept = mark.find((m) => m.row.isConnected && m.row.getBoundingClientRect().height > 0);
  return kept ? kept.top - layoutTop(kept.row) : 0;
};
/** The words start `by` px from where they now sit (plus whatever a running glide still has to go) and travel there; a short way takes less time. */
const glide = (el: HTMLElement, by: number) => {
  if (document.documentElement.dataset.resizing || windowResizing() || Math.abs(by) < 2) return;
  for (const log of logs(el)) slide(log, { y: by + slideY(log) }, { ms: Math.abs(by) < RENDERER.threadGlideShortPx ? 'fast' : 'base', curve: 'drawer' });
};

/**
 * Keeps the transcript pinned to the newest output while the reader is at the bottom. Scrolling up
 * stops following; `showJump` is then true once the reader is away from the end (`away`), and also while a turn runs or once something
 * new lands below.
 * `content` (fixed length) changes whenever the transcript grows; `resetKey` (the session) starts at the bottom again.
 * `olderOnly` is true for a change that only prepended older history (scroll-up paging): nothing new is below,
 * so it never counts as unseen output.
 */
/**
 * Polish A: where each chat was left. `get(key)` = px from the top edge of the view to the end (null = at the bottom, following), so the
 * "Latest" band or a taller message box does not move the place (ticket 1975); `set` is called as the reader scrolls. `ready` = the chat's first page is in, so a saved position can be applied once.
 */
export interface ScrollMemory { get(key: string): number | null; set(key: string, fromBottom: number | null): void }

export function useFollowLatest(ref: RefObject<HTMLElement | null>, content: readonly unknown[], resetKey: unknown, working: boolean, olderOnly = false,
  memory?: { store: ScrollMemory; ready: boolean },
  /** How many replies and messages the chat holds now: the jump control counts the ones that arrived since the reader scrolled away. */
  arrivals = 0) {
  const following = useRef(true);
  /** `arrivals` when the reader last stood at the bottom. */
  const seenArrivals = useRef(arrivals);
  if (following.current) seenArrivals.current = arrivals;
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
  /** ticket 2023: more than a nudge away from the end (the pill shows, whether or not anything runs). */
  const [far, setFar] = useState(false);

  /**
   * ticket 1606: the ONE writer of the bottom pin (`pinWriter.ts`). Every trigger asks;  it writes at once, never when already at
   * the bottom, and never against the reader's own wheel / touch / key. The scroll event a write causes is not read as the reader (lastTop).
   */
  /** True only while the write below runs (an environment that fires the scroll event at once must not read it as the reader). */
  const pinning = useRef(false);
  const writer = useRef<ReturnType<typeof createPinWriter> | null>(null);
  const writerEl = useRef<HTMLElement | null>(null);
  /** ticket 2016: the rows as last seen, so a glide starts where the words were. Null when that is no longer known. */
  const mark = useRef<Mark | null>(null);
  /** ticket 2016: a card arrived while the pin was waiting for the reader: the words glide when it is written, not before. */
  const glideOnWrite = useRef(false);
  const pinWriter = useCallback((el: HTMLElement) => {
    if (writer.current && writerEl.current === el) return writer.current;
    writer.current?.dispose();
    writerEl.current = el;
    let seenHeight = 0;
    let gliding = 0;
    writer.current = createPinWriter({
      // A glide still running is not content: pinning to it would chase the words and undo the glide.
      distance: () => { gliding = Math.max(0, ...Array.from(logs(el), slideOffset)); seenHeight = el.scrollHeight - gliding; return seenHeight - el.clientHeight - el.scrollTop; },
      write: () => {
        const from = el.scrollTop;
        pinning.current = true;
        el.scrollTop = gliding > 0 ? seenHeight - el.clientHeight : seenHeight;
        lastTop.current = el.scrollTop;
        lastHeight.current = el.scrollHeight;
        pinning.current = false;
        if (glideOnWrite.current) { glideOnWrite.current = false; glide(el, el.scrollTop - from); }
      },
      now: () => performance.now(),
      // ticket 1690: the reader scrolled up while this pin waited: never pull them back down.
      wanted: () => following.current && !moreBelow(el),
      later: (fn, ms) => { const id = window.setTimeout(fn, ms); return () => window.clearTimeout(id); },
    }, RENDERER.pinQuietMs);
    return writer.current;
  }, []);
  const pin = useCallback((el: HTMLElement) => { pinWriter(el).request(); }, [pinWriter]);
  /** Explicit jump (the button, a send, a restore): at once. */
  const pinNow = useCallback((el: HTMLElement) => { pinWriter(el).force(); }, [pinWriter]);
  /**
   * Idle: pin before paint. The "not saving this chat" note is appended after the result, and waiting a
   * frame left that note below the fold on the paint the check sampled.
   * Streaming: do not read scrollHeight on the commit (that forced a layout per token) and do not run a
   * frame loop. Flip an off-transcript probe so its ResizeObserver pins once after this commit's layout.
   * A hidden window does not arm that probe.
   */
  const workingRef = useRef(working);
  workingRef.current = working;
  const probeRef = useRef<HTMLElement | null>(null);
  const armProbe = useCallback(() => {
    if (document.visibilityState === 'hidden') return;
    const probe = probeRef.current;
    if (!probe) return;
    const arm = probe.dataset.arm === '1' ? '0' : '1';
    probe.dataset.arm = arm;
    probe.style.blockSize = `${arm}px`;
  }, []);
  const pinSoon = useCallback((el: HTMLElement) => {
    if (!following.current) return;
    if (!workingRef.current) { pin(el); return; }
    armProbe();
  }, [pin, armProbe]);
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === 'hidden') return;
      const el = ref.current;
      if (el) pinSoon(el);
    };
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, [ref, pinSoon]);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    /** The reader's own hand: a wheel, touch, key or press moments ago, or a press still held. */
    let lastInput = Number.NEGATIVE_INFINITY;
    let held = false;
    const readerMoving = () => held || performance.now() - lastInput < RENDERER.readerInputMs;
    const onScroll = () => {
      if (pinning.current) return;
      // The reader's own scroll moved the rows (a box change still waiting for its glide keeps the old mark).
      if (Math.abs(el.scrollTop - lastTop.current) > 1 && el.clientHeight === room) mark.current = markRows(el);
      const top = el.scrollTop;
      const height = el.scrollHeight;
      const scrolledUp = top < lastTop.current - 1;
      // Rows above the fold leaving pull scrollTop down by the same amount as the height. A reader
      // scroll does not: wheel, inertia, Page Up, Home, the scrollbar, and find all move the top by a
      // different amount than the height, including a small upward nudge while the height drops.
      const heightDrop = lastHeight.current - height;
      const topDrop = lastTop.current - top;
      // ticket 1709: a scroll up that ends exactly at the end is the browser clamping, never the reader (a reader scrolling up leaves
      // the end). The scroller growing does it: the "Latest" band leaving gives back its height, so reaching the bottom unmounted the
      // band, the clamp read as "scrolled up", the band came back, and the status line under it flickered until Latest stuck.
      const atEnd = height - el.clientHeight - top <= 1;
      const pulledByLayout = scrolledUp && (atEnd || (heightDrop > 1 && Math.abs(topDrop - heightDrop) <= 1));
      lastTop.current = top;
      lastHeight.current = height;
      setFar(!nearBottom(el));
      const mem = memRef.current;
      const key = keyRef.current;
      if (mem && typeof key === 'string' && restoreTo.current === null) {
        mem.store.set(key, nearBottom(el) ? null : height - top);
      }
      if (moreBelow(el)) { following.current = false; setAtBottom(false); setUnseen(true); captureSoon(); return; }
      if (pulledByLayout) return;
      // ticket 2023: rows that leave and come back in one frame (a reply starting) clamp the scroller and then grow it, so neither rule above
      // fits. This close to the end, with no hand on the wheel, a key or the scroll bar, it was the layout: keep following.
      if (scrolledUp && heightDrop > 1 && following.current && nearBottom(el) && !readerMoving()) { pin(el); return; }
      if (following.current && !scrolledUp) { pin(el); setAtBottom(true); setUnseen(false); return; }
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
    // The reader moving the view (the pin waits for them to stop).
    const onInput = (e: Event) => { lastInput = performance.now(); if (e.type === 'pointerdown') held = true; pinWriter(el).input(); };
    const inputs = ['wheel', 'touchmove', 'keydown', 'pointerdown'] as const;
    for (const t of inputs) el.addEventListener(t, onInput, { passive: true });
    // A drag of the scroll bar can last; its release is not always sent, so a pointer that moves with no button down ends it too.
    const onRelease = (e: PointerEvent) => { if (held && (e.type !== 'pointermove' || e.buttons === 0)) { held = false; lastInput = performance.now(); } };
    const releases = ['pointerup', 'pointercancel', 'pointermove'] as const;
    for (const t of releases) window.addEventListener(t, onRelease, { passive: true });
    // Off the transcript: flipping its block size must not change the chat's scroll height.
    const probe = document.createElement('div');
    probe.dataset.pinProbe = '';
    probe.style.position = 'fixed';
    probe.style.pointerEvents = 'none';
    probe.style.inlineSize = '0';
    probe.style.overflow = 'hidden';
    document.body.appendChild(probe);
    probeRef.current = probe;
    // After layout, not on a timer. One notification per probe flip (a content commit), then it stops.
    const late = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => { if (following.current && document.visibilityState !== 'hidden') pin(el); });
    late?.observe(probe);
    if (following.current && workingRef.current) armProbe();
    let width = el.clientWidth;
    let room = el.clientHeight;
    mark.current = null;
    // Any content-height change re-pins while following (the working row adds height without a new message).
    const ro = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(() => {
      if (document.visibilityState === 'hidden') { mark.current = null; return; }
      // ticket 2016: a card, a bar or the message box changed the thread's room: the words glide from where they were to where they are.
      const shift = room - el.clientHeight;
      room = el.clientHeight;
      if (following.current) {
        const before = mark.current;
        pin(el);
        if (before && room > 0 && Math.abs(shift) >= RENDERER.threadGlideMinPx) {
          // Already at the end: the words are in their new place, so glide now. Otherwise the pin is waiting and glides when it writes.
          if (el.scrollHeight - Math.max(0, ...Array.from(logs(el), slideOffset)) - el.clientHeight - el.scrollTop <= 1) {
            // Only the way the room went, and about as far: words that mostly arrived (a send, a long reply) just appear.
            const by = movedSince(before);
            if (by * shift > 0 && Math.abs(by) <= 2 * Math.abs(shift)) glide(el, by);
          } else glideOnWrite.current = true;
        }
        mark.current = markRows(el);
        return;
      }
      glideOnWrite.current = false;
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
      for (const t of inputs) el.removeEventListener(t, onInput);
      for (const t of releases) window.removeEventListener(t, onRelease);
      writer.current?.dispose(); writer.current = null; writerEl.current = null;
      if (anchorFrame) cancelAnimationFrame(anchorFrame);
      ro?.disconnect();
      observer.current = null;
      late?.disconnect();
      probe.remove();
      if (probeRef.current === probe) probeRef.current = null;
    };
  }, [ref, resetKey, pin, armProbe, pinWriter]);

  useLayoutEffect(() => {
    keyRef.current = resetKey;
    const saved = memRef.current && typeof resetKey === 'string' ? memRef.current.store.get(resetKey) : null;
    restoreTo.current = saved;
    following.current = saved === null;
    setAtBottom(saved === null);
    setFar(saved !== null);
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
      const fromEnd = restoreTo.current;
      restoreTo.current = null;
      el.scrollTop = Math.max(0, el.scrollHeight - fromEnd);
      lastTop.current = el.scrollTop;
      if (nearBottom(el)) { following.current = true; setAtBottom(true); }
      setFar(!nearBottom(el));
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
    // ticket 1975: the newest rows first; the thread ends at the bottom itself once they are in.
    if (moreBelow(el)) el.dispatchEvent(new CustomEvent(RENDERER.showLatestEvent));
    mark.current = null;
    pinNow(el);
    following.current = true;
    setAtBottom(true);
    setUnseen(false);
  }, [ref, pinNow]);

  // A chat switch starts the count again (the new chat's own total is its baseline).
  const countKey = useRef(resetKey);
  if (countKey.current !== resetKey) { countKey.current = resetKey; seenArrivals.current = arrivals; }
  const away = !atBottom && far;
  return { showJump: away || (!atBottom && (working || unseen)), away, jump, newCount: atBottom ? 0 : Math.max(0, arrivals - seenArrivals.current) };
}

/**
 * "↓ Latest": its OWN band under the transcript (ticket 1599: it used to float over the last lines of text). The band takes its height from the
 * thread's column, so the transcript above is a little shorter while it shows and no line is ever under the pill.
 */
export function JumpToLatest({ onJump, count = 0 }: { onJump: () => void; /** Messages that arrived since the reader scrolled away. */ count?: number }) {
  return (
    // ticket 1655: the band is mounted only while the pill shows (scrolled away from the bottom); at the bottom it takes no height at all.
    <div data-jump-band className="pointer-events-none flex h-10 shrink-0 items-center justify-center">
      <div className="flex justify-center">
        <Tooltip label="Jump to latest" keys={keysFor('transcript.jumpLatest')}><Button variant="secondary" size="sm" aria-label="Jump to latest" onClick={onJump} className="pointer-events-auto animate-popup-in shadow-menu">
          <ArrowDown aria-hidden />Latest
          {count > 0 ? <span data-jump-count className="tabular-nums text-muted-foreground">{`\u00b7 ${JUMP_LATEST.newCount(count)}`}</span> : null}
        </Button></Tooltip>
      </div>
    </div>
  );
}

/** Messages the reader would call new: each of their own messages and each agent message that says something (steps alone do not count). */
export function countArrivals(messages: readonly { role: string; parts: readonly { type: string; text?: string }[] }[]): number {
  let n = 0;
  for (const m of messages) {
    if (m.role === 'user') n += 1;
    else if (m.role === 'assistant' && m.parts.some((p) => p.type === 'text' && (p.text ?? '').trim() !== '')) n += 1;
  }
  return n;
}
