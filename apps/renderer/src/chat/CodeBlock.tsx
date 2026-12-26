import { ANSWER_MARKUP, CODE_FOLD, PERF } from '#config';
import { Check, Copy, WrapText } from 'lucide-react';
import { useContext, useEffect, useRef, useState } from 'react';
import { cn } from '../lib/cn';
import { IconButton, Reveal } from '../ui';
import { FoldChevron, useFold } from '../ui/Fold';
import { useFindHidden } from '../ui/findReveal';
import { CodeFoldMinContext, codeFoldId, codeFolds, codeKeepsRow, codeLineCount, codePreview } from './codeFold';
import { useFoldDefault } from './detailLevel';
import { RunButtons, RunConfirm, useRunShell } from './RunShell';
import { useCodeLinks } from './codeLinks';
import { loadHighlighter } from './highlight';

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
function diffTransformers(code: string) {
  const lines = code.split('\n');
  return [{
    line(this: { addClassToHast(node: object, cls: string): void }, node: object, n: number) {
      const c = diffLineClass(lines[n - 1] ?? '');
      if (c) this.addClassToHast(node, c);
    },
  }];
}

/**
 * ticket 1349: the highlighted HTML of blocks already painted, newest last. A chat opened again (or a block remounted by a fold or a list
 * window) shows its colours in the first frame instead of highlighting again: on a 400-turn chat that was 80 ms of every switch.
 * The HTML depends only on the language and the text (the theme is CSS variables), so a hit is exactly what highlighting would give.
 */
const painted = new Map<string, string>();
const paintedKey = (lang: string | undefined, text: string): string => `${lang ?? ''}\u0000${text}`;
function remember(key: string, html: string): void {
  painted.delete(key);
  painted.set(key, html);
  while (painted.size > PERF.codePaintCache) painted.delete(painted.keys().next().value!);
}

export function CodeBlock({ code, lang, lineNumbers = false, targetLine, targetNonce, foldLong = false, runnable = false, wrap: wrapProp }: { code: string; lang?: string | undefined; lineNumbers?: boolean; /** ticket 1247 r2: a file preview owns the wrap switch (a visible button in its own toolbar); the block then has no hover Wrap and fades its right edge while lines run past it. */ wrap?: boolean | undefined; /** ticket 317: 1-based line to scroll to and mark. */ targetLine?: number | undefined; targetNonce?: number | undefined; /** ticket 253: a block in an answer folds to a preview when long (a file preview never does). */ foldLong?: boolean; /** ticket 541: a block in an answer may get Run / Paste (shell blocks only; a file preview never does). */ runnable?: boolean }) {
  const foldMin = useContext(CodeFoldMinContext);
  const foldable = foldLong && codeFolds(code, foldMin, lang);
  const fold = useFold(foldable ? codeFoldId(code) : null, useFoldDefault('code'));
  const folded = foldable && !fold.open;
  const shown = folded ? codePreview(code) : code;
  const total = codeLineCount(code);
  const key = paintedKey(lang, shown);
  const [highlighted, setHighlighted] = useState<{ of: string; html: string } | null>(null);
  const html = highlighted?.of === shown ? highlighted.html : painted.get(key) ?? null;
  const root = useRef<HTMLDivElement>(null);
  // ticket 1718: while folded, the lines past the preview are not in the page; find still counts them and opens the block for a match there.
  useFindHidden(root, folded, () => code.split('\n').slice(CODE_FOLD.previewLines).join('\n'), () => { if (!fold.open) fold.toggle(); });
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
  const [ownWrap, setWrap] = useState(false);
  const wrap = wrapProp ?? ownWrap;
  useEffect(() => {
    if (painted.has(key)) return undefined; // painted before: `html` already reads it
    let live = true;
    const langId = lang ?? 'text';
    loadHighlighter().then((highlight) => highlight(shown, langId, DIFF_LANGS.has(langId) ? diffTransformers(shown) : undefined)).then(
      (h) => { const out = DIFF_LANGS.has(lang ?? '') ? withDiffGutter(h) : h; remember(key, out); if (live) setHighlighted({ of: shown, html: out }); },
      () => live && setHighlighted(null),
    );
    return () => { live = false; };
  }, [key, shown, lang]);
  const body = useRef<HTMLDivElement>(null);
  // ticket 634: paths and URLs in a block of an answer are links (a file preview's own code never is).
  const codeLinks = useCodeLinks(body, html, foldLong);
  // ticket 2031: in an answer the language sits inside the block and the buttons come over it on hover. A file preview keeps its row.
  const bare = foldLong && !codeKeepsRow(lang, code);
  const label = [lang, foldable ? CODE_FOLD.copy.lines(total) : ''].filter(Boolean).join(' · ');
  const pad = bare ? 'px-3 py-2' : 'px-3 pt-1 pb-3';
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
    <div ref={root} data-reveal-group="" data-testid="code-block" data-block data-wide-block data-folded={folded || undefined} className={cn('group/code relative overflow-hidden rounded-md bg-well text-well-foreground', foldLong && 'border border-separator')}>
      {/* ticket 1339: the language and the actions never sit on a long first line: there they have a strip in the flow. Ticket 1899: no rule under it, and no word when the block names no language. */}
      <div data-code-header className={cn('flex items-center type-caption', bare ? 'absolute top-2 right-3 layer-raised h-4' : 'h-control-sm gap-0.5 pl-3 pr-1')}>
        <span className={cn('min-w-0 truncate text-well-muted', !bare && 'mr-auto')}>{label}</span>
        <Reveal className={cn('flex items-center gap-0.5', bare && 'absolute top-1/2 -right-2 -translate-y-1/2 rounded-md bg-well')}>
        {run ? <RunButtons run={run} /> : null}
        {wrapProp === undefined ? (
          <IconButton label={wrap ? ANSWER_MARKUP.copy.wrapOff : ANSWER_MARKUP.copy.wrapOn} aria-pressed={wrap} size="xs" variant="quiet"
            className="text-well-muted hover:bg-well-border hover:text-well-foreground aria-pressed:text-well-foreground"
            onClick={() => setWrap(!wrap)}>
            <WrapText />
          </IconButton>
        ) : null}
        <IconButton label={copied ? ANSWER_MARKUP.copy.copied : ANSWER_MARKUP.copy.copyCode} size="xs" variant="quiet" className="text-well-muted hover:bg-well-border hover:text-well-foreground"
          onClick={copyCode}>
          {copied ? <Check /> : <Copy />}
        </IconButton>
        </Reveal>
      </div>
      {run?.confirming ? <RunConfirm run={run} /> : null}
      {html ? (
        <div ref={body} {...(foldable ? fold.panelProps : {})} {...codeLinks.bodyProps} className={cn('code-html code-scroll type-code', pad)} data-wrap={wrap || undefined} data-line-numbers={lineNumbers || undefined} data-hscroll-fade={(wrapProp === false) || undefined}
          dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre {...(foldable ? fold.panelProps : {})} className={cn('code-scroll type-code', pad)} data-wrap={wrap || undefined}><code>{shown}</code></pre>
      )}
      {codeLinks.menuEl}
      {foldable ? (
        <button {...fold.buttonProps} data-code-fold
          className={cn('flex min-h-control-sm w-full items-center gap-1.5 border-t border-well-border bg-well-raised px-3 text-left type-code text-well-muted transition-quick',
            'hover:bg-well-border hover:text-well-foreground focus-ring-inset')}>
          <FoldChevron open={fold.open} className="text-well-muted" />
          {fold.open ? CODE_FOLD.copy.showFewer : CODE_FOLD.copy.showAll(total)}
        </button>
      ) : null}
    </div>
  );
}
