import { lazy, Suspense } from 'react';

/** The markdown pipeline (react-markdown + remark/micromark) is its own chunk; prose shows as plain text until it lands. */
const Markdown = lazy(() => import('./Markdown').then((m) => ({ default: m.Markdown })));

export function LazyMarkdown({ text }: { text: string }) {
  return (
    <Suspense fallback={<div className="prose-idx whitespace-pre-wrap text-foreground">{text}</div>}>
      <Markdown text={text} />
    </Suspense>
  );
}
