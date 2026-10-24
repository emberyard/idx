import { isValidElement, type ReactNode } from 'react';
import ReactMarkdown, { type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { preload } from '../host/preload';
import { splitTarget } from '../files/openFile';
import { FileLink, useChatLinks, WebLink } from './ChatLinks';
import { CodeBlock } from './CodeBlock';
import { linkTarget, looksLikeFilePath } from './links';
import { remarkFilePaths } from './remarkFilePaths';
import { isShellBlock } from './shellRun';

const INLINE_CODE = 'rounded-sm border border-border bg-hover px-1 py-px font-mono text-code-inline';

const components: Components = {
  // ticket 222: a markdown table is a real, aligned table that scrolls sideways when it is wider than the transcript (never squeezed
  // into broken text, never widening the page).
  table: ({ children }) => (
    <div data-block data-table tabIndex={0} role="region" aria-label="Table" className="max-w-full overflow-x-auto overscroll-x-contain rounded-md focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/70">
      <table>{children}</table>
    </div>
  ),
  // ticket 541: a one-line fence with no language is told from inline code only here (its parent is a <pre>): a shell command in it
  // is a real block, so it can have Run. Anything else keeps the old look.
  pre: ({ children }) => {
    const only = Array.isArray(children) && children.length === 1 ? children[0] : children;
    if (isValidElement(only)) {
      const p = only.props as { className?: string; children?: ReactNode };
      const text = String(p.children ?? '').replace(/\n$/, '');
      if (!/language-/.test(p.className ?? '') && !text.includes('\n') && isShellBlock(undefined, text)) return <CodeBlock code={text} foldLong runnable />;
    }
    return <>{children}</>;
  },
  code({ className, children }) {
    const lang = /language-([\w+-]+)/.exec(className ?? '')?.[1];
    const text = String(children).replace(/\n$/, '');
    if (lang || text.includes('\n')) return <CodeBlock code={text} lang={lang} foldLong runnable />;
    const code = <code className={INLINE_CODE}>{children}</code>;
    // ticket 152: `design/screens.html` in inline code is a file link once it is known to exist.
    // ticket 365: `src/a.ts:12:5` is the file at that line.
    return looksLikeFilePath(splitTarget(text).abs, true) ? <FileLink path={text} allowSpaces>{code}</FileLink> : code;
  },
  a(props) {
    const { href, children } = props;
    // ticket 152: a path found in prose by remarkFilePaths.
    const marked = (props as Record<string, unknown>)['data-path'];
    if (typeof marked === 'string') return <FileLink path={marked}>{children}</FileLink>;
    const t = linkTarget(href);
    if (t.kind === 'web') return <WebLink url={t.url}>{children}</WebLink>;
    if (t.kind === 'file') return <FileLink path={t.path}>{children}</FileLink>;
    if (t.kind === 'mail') {
      return (
        <a href={t.url} className="text-foreground underline decoration-muted-foreground/50 underline-offset-2 transition-quick hover:decoration-foreground"
          onClick={(e) => { e.preventDefault(); void preload().openExternal(t.url); }}>
          {children}
        </a>
      );
    }
    // Any other scheme (javascript:, data:, custom app links…) is shown, never followed.
    return <span data-blocked-link>{children}</span>;
  },
};

const PLAIN = [remarkGfm];
const WITH_PATHS = [remarkGfm, remarkFilePaths];

export function Markdown({ text }: { text: string }) {
  // Paths in prose become links only where a transcript says where files open.
  const links = useChatLinks();
  return (
    <div className="prose-idx text-foreground">
      <ReactMarkdown remarkPlugins={links ? WITH_PATHS : PLAIN} components={components}>{text}</ReactMarkdown>
    </div>
  );
}
