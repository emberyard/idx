import { memo, useMemo } from 'react';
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
  const { done, tail, tailInFence } = useMemo(() => splitStreamBlocks(text), [text]);
  return (
    <div className="prose-idx text-foreground">
      {done.map((block, i) => <Block key={i} text={block} />)}
      {tail.trim() === '' ? null : tailInFence
        ? <pre key="tail" data-block className="overflow-x-auto whitespace-pre rounded-code border border-well-border bg-well p-3 font-mono text-code text-well-foreground">{tail}</pre>
        : <Block key="tail" text={tail} />}
    </div>
  );
}
