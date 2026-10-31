import { Fragment, type ReactNode } from 'react';

/**
 * Ticket 744: short model-written lines (recap, suggestions, summaries) show bold, italic and inline code.
 * Text nodes only: no raw HTML, and a markdown link is its label (nothing opens from the line itself).
 */

const TOKEN = /(`[^`\n]+`)|(\*\*[^*\n]+?\*\*)|(__[^_\n]+?__)|(\*[^*\n]+?\*)|(\[[^\]\n]+\]\([^)\n]+\))/g;

/** Markers removed, for a tooltip, a title or an accessible name. */
export function stripInlineMarkdown(text: string): string {
  return text
    .replace(/\[([^\]\n]+)\]\([^)\n]+\)/g, '$1')
    .replace(/`([^`\n]*)`/g, '$1')
    .replace(/\*\*([^*\n]+?)\*\*/g, '$1')
    .replace(/__([^_\n]+?)__/g, '$1')
    .replace(/(^|[\s(])\*([^*\n]+?)\*(?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/[*`]/g, '');
}

/** Inline markdown as elements. Anything that is not bold, italic, code or a link label stays as text. */
export function InlineMarkdown({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  let i = 0;
  for (const m of text.matchAll(TOKEN)) {
    const at = m.index ?? 0;
    if (at > i) nodes.push(text.slice(i, at));
    const raw = m[0];
    const key = `${at}`;
    if (raw.startsWith('`')) nodes.push(<code key={key} className="rounded-sm bg-hover px-0.5 font-mono">{raw.slice(1, -1)}</code>);
    else if (raw.startsWith('**') || raw.startsWith('__')) nodes.push(<strong key={key} className="font-medium">{raw.slice(2, -2)}</strong>);
    else if (raw.startsWith('*')) nodes.push(<em key={key}>{raw.slice(1, -1)}</em>);
    else {
      const label = /^\[([^\]\n]+)\]/.exec(raw)?.[1] ?? raw;
      nodes.push(<Fragment key={key}>{label}</Fragment>);
    }
    i = at + raw.length;
  }
  if (i < text.length) nodes.push(text.slice(i));
  return <>{nodes}</>;
}
