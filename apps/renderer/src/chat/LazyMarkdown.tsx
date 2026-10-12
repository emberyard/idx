import { lazy, Suspense } from 'react';
import type { Markdown as MarkdownType } from './Markdown';

/**
 * The markdown pipeline (react-markdown + remark/micromark) is its own chunk; prose shows as plain text until it lands.
 * Polish A: the chunk is fetched right after the first paint (`preloadMarkdown`), and once it is in, rows render it
 * directly, never through Suspense. A plain-text fallback swapped for markdown a frame later changed every row's height
 * (the transcript jumped on the first chat switch after launch).
 */
let loaded: typeof MarkdownType | null = null;
let loading: Promise<{ default: typeof MarkdownType }> | null = null;
export function preloadMarkdown(): Promise<{ default: typeof MarkdownType }> {
  loading ??= import('./Markdown').then((m) => { loaded = m.Markdown; return { default: m.Markdown }; });
  return loading;
}
const Markdown = lazy(preloadMarkdown);

export function LazyMarkdown({ text }: { text: string }) {
  if (loaded) { const M = loaded; return <M text={text} />; }
  return (
    <Suspense fallback={<div className="prose-idx whitespace-pre-wrap text-foreground">{text}</div>}>
      <Markdown text={text} />
    </Suspense>
  );
}
