import { ANSWER_MARKUP, CODE_FOLD } from '#config';
import { Check, Copy, WrapText } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { IconButton } from '../ui';
import { FoldChevron, useFold } from '../ui/Fold';
import { CodeFoldMinContext, codeFoldId, codeFolds, codeLineCount, codePreview } from './codeFold';
import { useFoldDefault } from './detailLevel';
import { RunButtons, RunConfirm, useRunShell } from './RunShell';
import { useCodeLinks } from './codeLinks';

/** Shiki is loaded on first use (its own chunk), so the app shell stays small. */
let highlighter: Promise<(code: string, lang: string) => Promise<string>> | null = null;
/** ticket 59: a diff fence paints its added / removed lines like the Diff panel (row tint + coloured text). */
const DIFF_LANGS = new Set(['diff', 'patch']);
/**
 * Ticket 1191: a diff fence keeps the line wash and gains a one-character gutter. The sign is lifted out of the first text
 * node so the row does not show it twice.
 */
export function withDiffGutter(html: string): string {
  const parts = html.split(/(?=<span class="line )/);
  return parts.map((part) => {
    const kind = part.startsWith('<span class="line diff-add">') ? 'add' : part.startsWith('<span class="line diff-del">') ? 'del' : null;
    if (!kind) return part;
    const open = kind === 'add' ? '<span class="line diff-add">' : '<span class="line diff-del">';
    const mark = kind === 'add' ? '+' : '−';
    return `${open}<span class="diff-gutter" data-diff-gutter>${mark}</span>${stripFirstSign(part.slice(open.length))}`;
  }).join('');
}

function stripFirstSign(inner: string): string {
  let inTag = false;
  for (let i = 0; i < inner.length; i++) {
    const c = inner[i]!;
    if (c === '<') inTag = true;
    else if (c === '>') inTag = false;
    else if (!inTag && (c === '+' || c === '-' || c === '\u2212')) return inner.slice(0, i) + inner.slice(i + 1);
  }
  return inner;
}

export function diffLineClass(line: string): 'diff-add' | 'diff-del' | 'diff-hunk' | null {
  if (line.startsWith('+++') || line.startsWith('---')) return null;
  if (line.startsWith('+')) return 'diff-add';
  if (line.startsWith('-')) return 'diff-del';
  if (line.startsWith('@@')) return 'diff-hunk';
  return null;
}
function loadHighlighter() {
  highlighter ??= import('shiki').then(({ codeToHtml, createCssVariablesTheme }) => {
    const theme = createCssVariablesTheme({ name: 'idx', variablePrefix: '--shiki-', fontStyle: true });
    return (code: string, lang: string) => {
      if (!DIFF_LANGS.has(lang)) return codeToHtml(code, { lang, theme });
      const lines = code.split('\n');
      return codeToHtml(code, { lang, theme, transformers: [{
        line(node, n) { const c = diffLineClass(lines[n - 1] ?? ''); if (c) this.addClassToHast(node, c); },
      }] });
    };
  });
  return highlighter;
}

export function CodeBlock({ code, lang, lineNumbers = false, targetLine, targetNonce, foldLong = false, runnable = false }: { code: string; lang?: string | undefined; lineNumbers?: boolean; /** ticket 317: 1-based line to scroll to and mark. */ targetLine?: number | undefined; targetNonce?: number | undefined; /** ticket 253: a block in an answer folds to a preview when long (a file preview never does). */ foldLong?: boolean; /** ticket 541: a block in an answer may get Run / Paste (shell blocks only; a file preview never does). */ runnable?: boolean }) {
  const foldMin = useContext(CodeFoldMinContext);
  const foldable = foldLong && codeFolds(code, foldMin, lang);
  const fold = useFold(foldable ? codeFoldId(code) : null, useFoldDefault('code'));
  const folded = foldable && !fold.open;
  const shown = folded ? codePreview(code) : code;
  const total = codeLineCount(code);
  const [highlighted, setHighlighted] = useState<{ of: string; html: string } | null>(null);
  const html = highlighted?.of === shown ? highlighted.html : null;
  const run = useRunShell(code, lang, runnable);
  const [copied, setCopied] = useState(false);
  const copiedTimer = useRef<number | null>(null);
  useEffect(() => () => { if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current); }, []);
  const copyCode = (): void => {
    const write = navigator.clipboard?.writeText(code);
    if (!write) return;
    void write.then(() => {
      setCopied(true);
      if (copiedTimer.current !== null) window.clearTimeout(copiedTimer.current);
      copiedTimer.current = window.setTimeout(() => { copiedTimer.current = null; setCopied(false); }, ANSWER_MARKUP.copy.copiedMs);
    }, () => setCopied(false));
  };
  /** ticket 801: one line stays one line. Wrap lines in the header turns wrapping on. */
  const [wrap, setWrap] = useState(false);
  useEffect(() => {
    let live = true;
    loadHighlighter().then((highlight) => highlight(shown, lang ?? 'text')).then(
      (h) => live && setHighlighted({ of: shown, html: DIFF_LANGS.has(lang ?? '') ? withDiffGutter(h) : h }),
      () => live && setHighlighted(null),
    );
    return () => { live = false; };
  }, [shown, lang]);
  const body = useRef<HTMLDivElement>(null);
  // ticket 634: paths and URLs in a block of an answer are links (a file preview's own code never is).
  const codeLinks = useCodeLinks(body, html, foldLong);
  // ticket 317: a path:line link from a terminal lands on that line (marked with a token tint, centred).
  useEffect(() => {
    const root = body.current;
    if (!root || html === null || targetLine === undefined) return;
    root.querySelectorAll('.line[data-target]').forEach((l) => l.removeAttribute('data-target'));
    const el = root.querySelectorAll('.line')[targetLine - 1];
    if (!el) return;
    el.setAttribute('data-target', '');
    el.scrollIntoView({ block: 'center' });
  }, [html, targetLine, targetNonce]);
  return (
    <div data-testid="code-block" data-block data-wide-block data-folded={folded || undefined} className="group/code relative overflow-hidden rounded-lg border border-well-border bg-well text-well-foreground">
      <div data-code-header className="absolute right-1.5 top-1.5 z-10 flex items-center gap-0.5 rounded-md bg-well-raised px-1 type-code opacity-0 transition-quick group-hover/code:opacity-100 group-focus-within/code:opacity-100">
        <span className="text-well-muted">{lang ? lang : 'Code'}{foldable ? ` · ${CODE_FOLD.copy.lines(total)}` : ''}</span>
        {run ? <RunButtons run={run} /> : null}
        <IconButton label={wrap ? ANSWER_MARKUP.copy.wrapOff : ANSWER_MARKUP.copy.wrapOn} aria-pressed={wrap} size="xs" variant="quiet"
          className="text-well-muted hover:bg-well-border hover:text-well-foreground aria-pressed:text-well-foreground"
          onClick={() => setWrap(!wrap)}>
          <WrapText />
        </IconButton>
        <IconButton label={copied ? ANSWER_MARKUP.copy.copied : ANSWER_MARKUP.copy.copyCode} size="xs" variant="quiet" className="text-well-muted hover:bg-well-border hover:text-well-foreground"
          onClick={copyCode}>
          {copied ? <Check /> : <Copy />}
        </IconButton>
      </div>
      {run?.confirming ? <RunConfirm run={run} /> : null}
      {html ? (
        <div ref={body} {...(foldable ? fold.panelProps : {})} {...codeLinks.bodyProps} className="code-html code-scroll p-3 type-code" data-wrap={wrap || undefined} data-line-numbers={lineNumbers || undefined}
          dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre {...(foldable ? fold.panelProps : {})} className="code-scroll p-3 type-code" data-wrap={wrap || undefined}><code>{shown}</code></pre>
      )}
      {codeLinks.menuEl}
      {foldable ? (
        <button {...fold.buttonProps} data-code-fold
          className={cn('flex min-h-control-sm w-full items-center gap-1.5 border-t border-well-border bg-well-raised px-3 text-left type-code text-well-muted transition-quick',
            'hover:bg-well-border hover:text-well-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring')}>
          <FoldChevron open={fold.open} className="text-well-muted" />
          {fold.open ? CODE_FOLD.copy.showFewer : CODE_FOLD.copy.showAll(total)}
        </button>
      ) : null}
    </div>
  );
}
