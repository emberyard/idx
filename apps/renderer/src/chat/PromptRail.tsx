import { LONG_CHAT, RENDERER } from '#config';
import { useEffect, useState, type RefObject } from 'react';
import { cn } from '../lib/cn';

/** ticket 802: one tick per prompt you sent. Click jumps there. The active tick is the prompt at the top edge. */
export function PromptRail({ scroller }: { scroller: RefObject<HTMLElement | null> }) {
  const [count, setCount] = useState(0);
  const [active, setActive] = useState(0);
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const read = (): void => {
      const rows = el.querySelectorAll<HTMLElement>('[data-user-row]');
      const n = rows.length;
      setCount((c) => (c === n ? c : n));
      if (n === 0) return;
      // Pinned to the latest row while a reply streams: the active tick is the last prompt. Do not measure every row.
      if (el.scrollHeight - el.scrollTop - el.clientHeight < 4) { setActive(n - 1); return; }
      const base = el.getBoundingClientRect().top;
      let at = 0;
      rows.forEach((row, i) => { if (row.getBoundingClientRect().top - base <= RENDERER.promptJumpMarginPx + 1) at = i; });
      setActive((a) => (a === at ? a : at));
    };
    read();
    // A streamed token mutates text inside a row. Only a new prompt row (or the log arriving after this effect) changes the ticks.
    const rowChange = (n: Node): boolean => n instanceof Element && (n.getAttribute('role') === 'log' || n.hasAttribute('data-user-row') || !!n.querySelector('[role=log], [data-user-row]'));
    const mo = new MutationObserver((records) => {
      if (records.some((r) => r.type === 'childList' && (rowChange(r.target) || [...r.addedNodes, ...r.removedNodes].some(rowChange)))) read();
    });
    mo.observe(el, { childList: true, subtree: true });
    el.addEventListener('scroll', read, { passive: true });
    return () => { mo.disconnect(); el.removeEventListener('scroll', read); };
  }, [scroller]);
  if (count < LONG_CHAT.railMinPrompts) return null;
  return (
    <nav data-testid="prompt-rail" aria-label={LONG_CHAT.railLabel} className="pointer-events-none absolute bottom-16 right-1 top-8 z-20 flex w-6 flex-col items-center justify-between opacity-0 transition-opacity group-hover/thread:opacity-100 focus-within:opacity-100">
      {Array.from({ length: count }, (_, i) => (
        <button key={i} type="button" data-prompt-tick={i} aria-current={i === active ? 'true' : undefined} aria-label={LONG_CHAT.promptTick(i + 1)}
          onClick={() => {
            const el = scroller.current;
            const row = el?.querySelectorAll<HTMLElement>('[data-user-row]')[i];
            if (!el || !row) return;
            el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - RENDERER.promptJumpMarginPx;
          }}
          className="pointer-events-auto inline-flex size-6 shrink-0 items-center justify-center">
          <span className={cn('size-1.5 rounded-full', i === active ? 'bg-foreground/80' : 'bg-muted-foreground/40')} />
        </button>
      ))}
    </nav>
  );
}
