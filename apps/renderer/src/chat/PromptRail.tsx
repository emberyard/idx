import { LONG_CHAT, RENDERER } from '#config';
import { useEffect, useRef, useState, type RefObject } from 'react';
import { cn } from '../lib/cn';
import { useIdxStore } from '../store/context';

/** An even spread of at most `max` of `n` indexes, first and last kept. */
export function tickIndexes(n: number, max: number): number[] {
  if (n <= max) return Array.from({ length: n }, (_, i) => i);
  return Array.from({ length: max }, (_, k) => Math.round((k * (n - 1)) / (max - 1)));
}

/**
 * ticket 802: one tick per prompt you sent. Click jumps there. The active tick is the prompt at the top edge.
 * ticket 1975: the ticks mean the whole loaded chat (the thread lists its prompts), not only the rows on screen.
 */
export function PromptRail({ scroller, sessionId }: { scroller: RefObject<HTMLElement | null>; sessionId: string }) {
  const store = useIdxStore();
  const [{ list, partial }, setPrompts] = useState<{ list: string; partial: boolean }>({ list: '', partial: false });
  const [active, setActive] = useState(0);
  const ids = useRef<string[]>([]);
  ids.current = list ? list.split(' ') : [];
  useEffect(() => {
    const el = scroller.current;
    if (!el) return undefined;
    const read = (): void => {
      const log = el.querySelector('[data-prompts]');
      // Prompts of the earlier parts a chat was carried over from are on screen above it, outside its own list.
      const carried = [...el.querySelectorAll('[data-earlier-parts] [data-user-row]')].map((r) => r.getAttribute('data-prompt-id'));
      const next = { list: [...carried, log?.getAttribute('data-prompts')].filter(Boolean).join(' '), partial: log?.hasAttribute('data-earlier') ?? false };
      setPrompts((p) => (p.list === next.list && p.partial === next.partial ? p : next));
      const all = next.list ? next.list.split(' ') : [];
      if (all.length === 0) return;
      // Pinned to the latest row while a reply streams: the active tick is the last prompt. Do not measure every row.
      if (el.dataset.moreBelow !== '1' && el.scrollHeight - el.scrollTop - el.clientHeight < 4) { setActive(all.length - 1); return; }
      const base = el.getBoundingClientRect().top;
      let above = -1;
      let first = -1;
      for (const row of el.querySelectorAll<HTMLElement>('[data-user-row]')) {
        const i = all.indexOf(row.getAttribute('data-prompt-id') ?? '');
        if (i < 0) continue;
        if (first < 0) first = i;
        if (row.getBoundingClientRect().top - base > RENDERER.promptJumpMarginPx + 1) break;
        above = i;
      }
      setActive(above >= 0 ? above : Math.max(0, first - 1));
    };
    read();
    // A streamed token mutates text inside a row. Only a new prompt row (or the log arriving after this effect) changes the ticks.
    const rowChange = (n: Node): boolean => n instanceof Element && (n.getAttribute('role') === 'log' || n.hasAttribute('data-user-row') || !!n.querySelector('[role=log], [data-user-row]'));
    const mo = new MutationObserver((records) => {
      if (records.some((r) => r.type === 'attributes' || (rowChange(r.target) || [...r.addedNodes, ...r.removedNodes].some(rowChange)))) read();
    });
    mo.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['data-prompts', 'data-earlier'] });
    el.addEventListener('scroll', read, { passive: true });
    return () => { mo.disconnect(); el.removeEventListener('scroll', read); };
  }, [scroller, sessionId]);
  const count = ids.current.length;
  if (count < LONG_CHAT.railMinPrompts) return null;
  const ticks = tickIndexes(count, LONG_CHAT.railMaxTicks);
  const on = ticks.findLast((i) => i <= active) ?? 0;
  return (
    <nav data-reveal="" data-testid="prompt-rail" aria-label={LONG_CHAT.railLabel} className="absolute bottom-16 right-1 top-8 layer-float flex w-6 flex-col items-center justify-between transition-quick">
      {ticks.map((i) => (
        <button key={i} type="button" data-prompt-tick={i} aria-current={i === on ? 'true' : undefined} aria-label={(partial ? LONG_CHAT.promptTickLoaded : LONG_CHAT.promptTick)(i + 1)}
          onClick={() => {
            const el = scroller.current;
            const id = ids.current[i];
            if (!el || !id) return;
            const row = [...el.querySelectorAll<HTMLElement>('[data-user-row]')].find((r) => r.getAttribute('data-prompt-id') === id);
            if (row) { el.scrollTop += row.getBoundingClientRect().top - el.getBoundingClientRect().top - RENDERER.promptJumpMarginPx; return; }
            // Not on screen: the thread mounts the part around it (the same jump a search hit makes).
            store.setState((s) => ({ transcriptTarget: { sessionId, messageId: id, prompt: true, nonce: (s.transcriptTarget?.nonce ?? 0) + 1 } }));
          }}
          className="pointer-events-auto inline-flex size-6 min-h-0 items-center justify-center">
          <span className={cn('size-1.5 rounded-full', i === on ? 'bg-foreground/80' : 'bg-muted-foreground/40')} />
        </button>
      ))}
    </nav>
  );
}
