import { Check, Copy, WrapText } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { IconButton } from '../ui';

/** Shiki is loaded on first use (its own chunk), so the app shell stays small. */
let highlighter: Promise<(code: string, lang: string) => Promise<string>> | null = null;
/** ticket 59: a ```diff block paints its added / removed lines like the Diff panel (row tint + coloured text). */
const DIFF_LANGS = new Set(['diff', 'patch']);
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

export function CodeBlock({ code, lang, lineNumbers = false, targetLine, targetNonce }: { code: string; lang?: string | undefined; lineNumbers?: boolean; /** ticket 317: 1-based line to scroll to and mark. */ targetLine?: number | undefined; targetNonce?: number | undefined }) {
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  /** Soft-wrap by default; the header toggle turns it off for wide code. */
  const [wrap, setWrap] = useState(true);
  useEffect(() => {
    let live = true;
    loadHighlighter().then((highlight) => highlight(code, lang ?? 'text')).then(
      (h) => live && setHtml(h),
      () => live && setHtml(null),
    );
    return () => { live = false; };
  }, [code, lang]);
  const body = useRef<HTMLDivElement>(null);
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
    <div data-testid="code-block" data-block className="overflow-hidden rounded-code border border-well-border bg-well text-well-foreground">
      <div data-code-header className="flex h-control-sm items-center gap-0.5 border-b border-well-border bg-well-raised pl-3 pr-1 font-mono text-2xs text-well-muted">
        <span className="flex-1">{lang ?? 'text'}</span>
        <IconButton label={wrap ? 'Disable line wrap' : 'Wrap lines'} aria-pressed={wrap} size="xs" variant="ghost-muted"
          className="text-well-muted hover:bg-well-border hover:text-well-foreground aria-pressed:text-well-foreground"
          onClick={() => setWrap(!wrap)}>
          <WrapText />
        </IconButton>
        <IconButton label={copied ? 'Copied' : 'Copy code'} size="xs" variant="ghost-muted" className="text-well-muted hover:bg-well-border hover:text-well-foreground"
          onClick={() => { void navigator.clipboard?.writeText(code); setCopied(true); }}>
          {copied ? <Check /> : <Copy />}
        </IconButton>
      </div>
      {html ? (
        <div ref={body} className="code-html code-scroll p-3 font-mono text-code" data-wrap={wrap || undefined} data-line-numbers={lineNumbers || undefined}
          dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="code-scroll p-3 font-mono text-code" data-wrap={wrap || undefined}><code>{code}</code></pre>
      )}
    </div>
  );
}
