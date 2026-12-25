import { createElement, isValidElement, memo, useContext, useMemo, useRef, type ReactElement, type ReactNode } from 'react';
import ReactMarkdown, { defaultUrlTransform, type Components } from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { Copy } from 'lucide-react';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { IconButton, Reveal } from '../ui';
import { splitTarget } from '../files/openFile';
import { FileLink, KnownPathsContext, MESSAGE_LINK, useChatLinks, WebLink } from './ChatLinks';
import { CodeBlock } from './CodeBlock';
import { findLinksInText, wholeSpanPath, type LinkHit } from './linkDetect';
import { linkTarget } from './links';
import { BareChatRef, ChatRefLink } from './ChatRefLink';
import { remarkChatRefs } from './remarkChatRefs';
import { remarkFilePaths } from './remarkFilePaths';
import { localImageUrl, MarkdownBaseContext } from './markdownBase';
import { ANSWER_MARKUP, PERF, chatIdFromHref } from '#config';
import { MermaidBlock } from './MermaidBlock';
import { isShellBlock } from './shellRun';
import { INLINE_CODE } from '../ui/InlineCode';


/** ticket 917: in a markdown page a relative picture is looked up beside the file; anything not local shows its alt text. In a chat (no folder) it stays as is. */
function Img({ src, alt, title }: { src?: string | undefined; alt?: string | undefined; title?: string | undefined }) {
  const dir = useContext(MarkdownBaseContext);
  if (dir === null) return <img src={src} alt={alt} title={title} className="max-w-full h-auto" />;
  const url = localImageUrl(dir, src);
  return url === null ? <span data-blocked-image>{alt}</span> : <img src={url} alt={alt} title={title} loading="lazy" className="max-w-full h-auto" />;
}

/** ticket 2004: the cells as tab-separated lines, which a spreadsheet pastes as a table. */
const tableText = (table: HTMLTableElement): string => [...table.rows].map((r) => [...r.cells].map((c) => (c.textContent ?? '').replace(/\s+/g, ' ').trim()).join('\t')).join('\n');
function Table({ children }: { children?: ReactNode }) {
  const ref = useRef<HTMLTableElement>(null);
  return (
    <div data-block data-wide-block data-table-block data-reveal-group="" className="relative">
      <div data-table tabIndex={0} role="region" aria-label={ANSWER_MARKUP.copy.table} className="max-w-full overflow-x-auto overscroll-x-contain rounded-md focus-ring">
        <table ref={ref}>{children}</table>
      </div>
      {/* ticket 2004: in the gap under the table: no cell is covered, and the table is no taller (a taller one made a long chat jump while scrolling). */}
      <Reveal as="div" data-find-ignore="" className="absolute top-full right-0">
        <IconButton label={ANSWER_MARKUP.copy.copyTable} size="xs" variant="quiet" data-copy-table onClick={() => { if (ref.current) void copyText(tableText(ref.current), ANSWER_MARKUP.copy.table); }}>
          <Copy />
        </IconButton>
      </Reveal>
    </div>
  );
}

/** ticket 926: every block of text picks its own direction (an Arabic or Hebrew line reads right to left inside an English reply). */
const auto = (Tag: 'p' | 'li' | 'td' | 'th' | 'h1' | 'h2' | 'h3' | 'h4' | 'h5' | 'h6' | 'blockquote') => ({ node: _node, ...rest }: { node?: unknown } & object) => createElement(Tag, { dir: 'auto', ...rest });

const components: Components = {
  p: auto('p'), li: auto('li'), td: auto('td'), th: auto('th'), blockquote: auto('blockquote'),
  h1: auto('h1'), h2: auto('h2'), h3: auto('h3'), h4: auto('h4'), h5: auto('h5'), h6: auto('h6'),
  img: (props) => <Img src={typeof props.src === 'string' ? props.src : undefined} alt={props.alt} title={props.title} />,
  // ticket 222: a markdown table is a real, aligned table that scrolls sideways when it is wider than the transcript (never squeezed
  // into broken text, never widening the page).
  table: ({ children }) => <Table>{children}</Table>,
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
    if (lang === ANSWER_MARKUP.diagramLang) return <MermaidBlock code={text} />;
    if (lang || text.includes('\n')) return <CodeBlock code={text} lang={lang} foldLong runnable />;
    const code = <code className={INLINE_CODE}>{children}</code>;
    // ticket 152 / ticket 634: inline code that is one path or URL as a whole is a link (`design/screens.html`, `src/a.ts:12:5`,
    // `/Users/r/Application Support/x.html`, `~/x`, `file:///…`); a path only once main says it is there.
    const link = inlineCodeLink(text);
    if (link?.kind === 'web') return <WebLink url={link.value}>{code}</WebLink>;
    return link ? <FileLink path={link.value}>{code}</FileLink> : code;
  },
  a(props) {
    const { href, children } = props;
    // ticket 152: a path found in prose by remarkFilePaths.
    const marked = (props as Record<string, unknown>)['data-path'];
    if (typeof marked === 'string') return <FileLink path={marked}>{children}</FileLink>;
    // ticket 634: [Grok](file:///Users/…/Application%20Support/…/grok.html) and [spec](docs/spec.md): any local target, checked on disk.
    const t = linkTarget(href);
    if (t.kind === 'web') return <WebLink url={t.url} smart>{children}</WebLink>;
    if (t.kind === 'file') return <FileLink path={t.path}>{children}</FileLink>;
    // ticket 1497: [title](idx://chat/<id>) opens that chat.
    if (t.kind === 'chat') return (props as Record<string, unknown>)['data-bare'] ? <BareChatRef id={t.id}>{children}</BareChatRef> : <ChatRefLink id={t.id}>{children}</ChatRefLink>;
    if (t.kind === 'mail') {
      return (
        <a href={t.url} className={MESSAGE_LINK}
          onClick={(e) => { e.preventDefault(); void preload().openExternal(t.url); }}>
          {children}
        </a>
      );
    }
    // Any other scheme (javascript:, data:, custom app links…) is shown, never followed.
    return <span data-blocked-link>{children}</span>;
  },
};

/**
 * ticket 634: react-markdown's default drops `file:` hrefs (so `[Grok](file:///…/grok.html)` became plain text). A local file:
 * URL is kept and checked on disk like any path; ticket 1497: an exact chat link (`idx://chat/<id>`) is kept; every other href keeps the
 * default (javascript: and the like are dropped).
 */
export const urlTransform = (url: string): string => (/^file:\/\//i.test(url) || chatIdFromHref(url) !== null ? url : defaultUrlTransform(url));

const PLAIN = [remarkGfm, remarkChatRefs];
const WITH_PATHS = [remarkGfm, remarkChatRefs, remarkFilePaths];

/** ticket 1177: table numbers: a number, with an optional sign, currency, thousands separators, decimals and a unit or percent ("1,204", "−13%", "$0.76", "42 ms"). */
const NUMERIC_CELL = /^[+\-\u2212]?[$\u20ac\u00a3]?\d[\d,.\s]*(?:%|ms|s|k|m|b|x|kb|mb|gb|h|min|d)?$/i;
interface HastNode { type: string; tagName?: string; properties?: Record<string, unknown>; children?: HastNode[]; value?: string }
const hastText = (n: HastNode): string => (n.type === 'text' ? n.value ?? '' : (n.children ?? []).map(hastText).join(''));
const cellsOf = (row: HastNode): HastNode[] => (row.children ?? []).filter((c) => c.tagName === 'td' || c.tagName === 'th');
const rowsOf = (n: HastNode): HastNode[] => (n.children ?? []).flatMap((c) => (c.tagName === 'tr' ? [c] : c.tagName === 'thead' || c.tagName === 'tbody' ? rowsOf(c) : []));
/** The `num` class (right-aligned, tabular figures) on every column whose body cells all read as numbers. A column the markdown aligns itself is left alone. */
function markNumericColumns(node: HastNode): void {
  if (node.tagName === 'table') {
    const rows = rowsOf(node);
    const body = rows.filter((r) => cellsOf(r).some((c) => c.tagName === 'td'));
    const width = Math.max(0, ...rows.map((r) => cellsOf(r).length));
    for (let col = 0; col < width; col++) {
      const cells = body.map((r) => cellsOf(r)[col]).filter((c): c is HastNode => c !== undefined);
      if (cells.length === 0 || !cells.every((c) => NUMERIC_CELL.test(hastText(c).trim()))) continue;
      for (const r of rows) {
        const c = cellsOf(r)[col];
        if (!c || c.properties?.align) continue;
        const cls = c.properties?.className;
        c.properties = { ...(c.properties ?? {}), className: [...(Array.isArray(cls) ? cls : []), 'num'] };
      }
    }
  }
  for (const c of node.children ?? []) markNumericColumns(c);
}
const rehypeNumericColumns = () => (tree: HastNode): void => markNumericColumns(tree);
const REHYPE = [rehypeNumericColumns];

/** ticket 634: inline code that is a single link as a whole, else null. */
export function inlineCodeLink(text: string): LinkHit | null {
  const t = text.trim();
  const whole = wholeSpanPath(t);
  if (whole !== null) return { start: 0, end: t.length, kind: 'file', value: whole };
  const hits = findLinksInText(t, 'code');
  const only = hits.length === 1 ? hits[0]! : null;
  return only && only.start === 0 && only.end === t.length ? only : null;
}

/** ticket 634: the full paths a message names (so `skill-test-2/grok.html` later in it resolves to the same file). */
export function knownPaths(text: string): string[] {
  const out = new Set<string>();
  for (const line of text.split('\n')) {
    const whole = wholeSpanPath(line.replace(/^[\s>*+-]+/, ''));
    if (whole?.startsWith('/')) out.add(splitTarget(whole).abs);
    for (const h of findLinksInText(line, 'code')) if (h.kind === 'file' && h.value.startsWith('/')) out.add(splitTarget(h.value).abs.replace(/\/+$/, ''));
  }
  return [...out];
}

/**
 * ticket 926: `![shot](my shots/a b.png)` is not a CommonMark image (a destination with spaces needs angle brackets), so it showed as raw
 * text. Such a destination is wrapped in `<…>` before parsing; code fences and destinations with a title are left alone.
 */
export function fixImagePaths(text: string): string {
  if (!text.includes('![')) return text;
  return text.split(/(^(?:\x60{3}|~{3})[^\n]*\n[\s\S]*?^(?:\x60{3}|~{3})\s*$)/m)
    .map((part, i) => (i % 2 === 1 ? part : part.replace(/!\[([^\]\n]*)\]\(([^()<>"'\n]*\s[^()<>"'\n]*)\)/g, (_m, alt: string, dest: string) => `![${alt}](<${dest.trim()}>)`)))
    .join('');
}

/** A streamed sentence with no markup skips the markdown parser. Markers still take the full path. */
function plainProse(text: string): boolean {
  return text.length > 0 && !/[#*_`[\]|>~\-]/.test(text) && !/(^|\n)\s*\d+\. /.test(text);
}

/**
 * ticket 1352: a message's parsed markdown (the element tree react-markdown builds, and the full paths it names), kept by its text, newest last.
 * React elements are plain descriptions, so the same tree mounts again as it did the first time: a chat opened again skips the parser.
 */
const parsed = new Map<string, { tree: ReactElement; known: string[] }>();
export function parseMarkdown(text: string, links: boolean): { tree: ReactElement; known: string[] } {
  const key = `${links ? 1 : 0}\n${text}`;
  const hit = parsed.get(key);
  if (hit) { parsed.delete(key); parsed.set(key, hit); return hit; }
  const tree = ReactMarkdown({ children: fixImagePaths(text), remarkPlugins: links ? WITH_PATHS : PLAIN, rehypePlugins: REHYPE, components, urlTransform });
  const entry = { tree, known: links ? knownPaths(text) : [] };
  parsed.set(key, entry);
  while (parsed.size > PERF.markdownCache) parsed.delete(parsed.keys().next().value!);
  return entry;
}

export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const links = useChatLinks();
  // Hooks stay above the plain-prose return: a token can flip a sentence into a path or a list.
  const plain = plainProse(text) && !text.includes('/');
  const withLinks = !!links;
  const md = useMemo(() => (plain ? null : parseMarkdown(text, withLinks)), [plain, withLinks, text]);
  if (!md) {
    return <div className="prose-idx text-foreground"><p dir="auto" className="whitespace-pre-wrap">{text}</p></div>;
  }
  return (
    <div className="prose-idx text-foreground">
      <KnownPathsContext.Provider value={md.known}>{md.tree}</KnownPathsContext.Provider>
    </div>
  );
});
