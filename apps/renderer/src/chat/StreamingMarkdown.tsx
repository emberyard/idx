import { memo, useMemo, useRef } from 'react';
import type { StreamGrowth } from './streamBlocks';
import { LazyMarkdown } from './LazyMarkdown';
import { splitStreamBlocks } from './streamBlocks';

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
      ? <pre key={slot} data-block className="overflow-x-auto whitespace-pre rounded-lg border border-well-border bg-well p-3 type-code text-well-foreground">{tail}</pre>
      : <Block key={slot} text={tail} />;
  // One keyed list (keys only match within the same list): the tail and the block it becomes are the same child.
  // The caret is out of flow (absolute, a hairline). It adds no line box, so a streamed token never moves the rows around it.
  // It does not blink. When the answer row replaces this one, the caret is cut with it (no exit delay on the swap).
  return (
    <div className="prose-idx relative text-foreground">
      {[...done.map((block, i) => <Block key={i} text={block} />), tailEl]}
      <span aria-hidden data-stream-caret className="stream-caret" />
    </div>
  );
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
  return (
    <div data-testid="code-block-streaming" data-block className="group/code relative overflow-hidden rounded-lg border border-well-border bg-well text-well-foreground">
      <div data-code-header className="absolute right-1.5 top-1.5 z-10 rounded-md bg-well-raised px-1 type-code opacity-0 transition-quick group-hover/code:opacity-100 group-focus-within/code:opacity-100">
        <span className="text-well-muted">{lang ? lang : 'Code'}</span>
      </div>
      <pre className="code-scroll p-3 type-code"><code>{code}</code></pre>
    </div>
  );
}
