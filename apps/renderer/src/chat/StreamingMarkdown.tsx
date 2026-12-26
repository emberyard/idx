import { memo, useLayoutEffect, useMemo, useRef } from 'react';
import type { StreamGrowth } from './streamBlocks';
import { LazyMarkdown } from './LazyMarkdown';
import { cn } from '../lib/cn';
import { codeKeepsRow } from './codeFold';
import { hidePartialLink, splitStreamBlocks } from './streamBlocks';

/** A finished block: parsed once, then skipped by memo while later blocks stream in. */
const Block = memo(function Block({ text }: { text: string }) {
  return <LazyMarkdown text={text} />;
});

/**
 * A reply that is still streaming. Re-parsing the whole markdown on every frame grows with the reply's length
 * (a minute of output saturated the main thread), so completed blocks are memoised and only the block being
 * written is re-rendered. An unclosed code fence shows as plain code until it closes (no highlighting churn).
 * When the turn ends the row renders the whole text once with the normal Markdown component.
 */
export function StreamingMarkdown({ text }: { text: string }) {
  const growth = useRef<StreamGrowth | null>(null);
  const { done, tail, tailInFence } = useMemo(() => {
    const next = splitStreamBlocks(text, growth.current);
    growth.current = { text, done: next.done, tail: next.tail, tailInFence: next.tailInFence };
    return next;
  }, [text]);
  // Polish A: the tail is keyed by the slot it will take once complete, so finishing a block keeps the same element
  // (it used to remount under a new key, and the reply jumped as it streamed).
  const slot = done.length;
  const fence = tailInFence ? openFence(tail) : null;
  const tailEl = tail.trim() === '' ? null : fence
    ? <CodeShell key={slot} lang={fence.lang} code={fence.code} />
    : tailInFence
      ? <pre key={slot} data-block className="overflow-x-auto whitespace-pre rounded-md bg-well p-3 type-code text-well-foreground">{tail}</pre>
      : <Block key={slot} text={hidePartialLink(tail)} />;
  // The caret sits after the last character written. It is measured, so it stays out of flow and moves nothing.
  const box = useRef<HTMLDivElement>(null);
  const caret = useRef<HTMLSpanElement>(null);
  useLayoutEffect(() => { if (box.current && caret.current) placeCaret(box.current, caret.current); });
  // One keyed list (keys only match within the same list): the tail and the block it becomes are the same child.
  // The caret is out of flow (absolute, a hairline). It adds no line box, so a streamed token never moves the rows around it.
  // It does not blink. When the answer row replaces this one, the caret is cut with it (no exit delay on the swap).
  return (
    <div ref={box} className="prose-idx relative text-foreground">
      {[...done.map((block, i) => <Block key={i} text={block} />), tailEl]}
      <span ref={caret} aria-hidden data-stream-caret className="stream-caret" />
    </div>
  );
}

/** Puts the caret at the end of the last non-blank text inside `box`. Where nothing can be measured it keeps its CSS place (the start of the last line). */
function placeCaret(box: HTMLElement, caret: HTMLElement): void {
  const walker = document.createTreeWalker(box, NodeFilter.SHOW_TEXT);
  // Backwards from the caret (the box's last child): a long reply is not walked through on every word.
  walker.currentNode = caret;
  let last = walker.previousNode() as Text | null;
  while (last && !last.data.trim()) last = walker.previousNode() as Text | null;
  if (!last) return;
  const end = last.data.trimEnd().length;
  const range = document.createRange();
  range.setStart(last, end - 1);
  range.setEnd(last, end);
  const rects = range.getClientRects?.();
  const at = rects?.[rects.length - 1];
  if (!at) return;
  const base = box.getBoundingClientRect();
  Object.assign(caret.style, { left: `${Math.min(at.right - base.left, base.width)}px`, top: `${at.top - base.top}px`, height: `${at.height}px`, bottom: 'auto', margin: '0' });
}

/** A tail that is one code fence still being written: its language and the code so far. */
function openFence(tail: string): { lang: string | undefined; code: string } | null {
  const m = /^ {0,3}(?:`{3,}|~{3,})([^\n`]*)\n?([\s\S]*)$/.exec(tail);
  if (!m) return null;
  const lang = m[1]?.trim().split(/\s+/)[0];
  return { lang: lang || undefined, code: m[2] ?? '' };
}

/**
 * Polish A: an unfinished code fence drawn in the finished code block's frame (header row, padding, mono size), so the
 * block keeps its size and place when the fence closes and the highlighted block replaces it. Not highlighted while
 * it streams (no highlighting churn).
 */
function CodeShell({ lang, code }: { lang: string | undefined; code: string }) {
  const bare = !codeKeepsRow(lang, code);
  return (
    <div data-reveal-group="" data-testid="code-block-streaming" data-block className="group/code relative overflow-hidden rounded-md border border-separator bg-well text-well-foreground">
      <div data-code-header className={cn('flex items-center type-caption', bare ? 'absolute top-2 right-3 h-4' : 'h-control-sm pl-3 pr-1')}>
        <span className="mr-auto min-w-0 truncate text-well-muted">{lang}</span>
      </div>
      <pre className={cn('code-scroll px-3 type-code', bare ? 'py-2' : 'pt-1 pb-3')}><code>{code}</code></pre>
    </div>
  );
}
