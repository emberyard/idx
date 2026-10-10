import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { preload } from '../host/preload';
import { CodeBlock } from './CodeBlock';

const components: Components = {
  pre: ({ children }) => <>{children}</>,
  code({ className, children }) {
    const lang = /language-([\w+-]+)/.exec(className ?? '')?.[1];
    const text = String(children).replace(/\n$/, '');
    if (lang || text.includes('\n')) return <CodeBlock code={text} lang={lang} />;
    return <code className="rounded-sm border border-border bg-hover px-1 py-px font-mono text-code-inline">{children}</code>;
  },
  a: ({ href, children }) => (
    <a href={href} className="text-foreground underline decoration-muted-foreground/50 underline-offset-2 transition-quick hover:decoration-foreground"
      onClick={(e) => { e.preventDefault(); if (href) void preload().openExternal(href); }}>
      {children}
    </a>
  ),
};

export function Markdown({ text }: { text: string }) {
  return (
    <div className="prose-idx text-foreground">
      <ReactMarkdown remarkPlugins={[remarkGfm]} components={components}>{text}</ReactMarkdown>
    </div>
  );
}
