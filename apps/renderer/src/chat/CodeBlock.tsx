import { Check, Copy } from 'lucide-react';
import { useEffect, useState } from 'react';
import { IconButton } from '../ui';

/** Shiki is loaded on first use (its own chunk), so the app shell stays small. */
let highlighter: Promise<(code: string, lang: string) => Promise<string>> | null = null;
function loadHighlighter() {
  highlighter ??= import('shiki').then(({ codeToHtml, createCssVariablesTheme }) => {
    const theme = createCssVariablesTheme({ name: 'idx', variablePrefix: '--shiki-', fontStyle: true });
    return (code: string, lang: string) => codeToHtml(code, { lang, theme });
  });
  return highlighter;
}

export function CodeBlock({ code, lang, lineNumbers = false }: { code: string; lang?: string | undefined; lineNumbers?: boolean }) {
  const [html, setHtml] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    let live = true;
    loadHighlighter().then((highlight) => highlight(code, lang ?? 'text')).then(
      (h) => live && setHtml(h),
      () => live && setHtml(null),
    );
    return () => { live = false; };
  }, [code, lang]);
  return (
    <div data-testid="code-block" className="my-3 overflow-hidden rounded-code border border-well-border bg-well text-well-foreground">
      <div className="flex h-control-xs items-center justify-between pl-3 pr-1 text-2xs text-well-muted">
        <span>{lang ?? 'text'}</span>
        <IconButton label={copied ? 'Copied' : 'Copy code'} size="xs" variant="ghost-muted"
          onClick={() => { void navigator.clipboard?.writeText(code); setCopied(true); }}>
          {copied ? <Check /> : <Copy />}
        </IconButton>
      </div>
      {html ? (
        <div className="code-html overflow-x-auto px-3 pb-3 font-mono text-code" data-line-numbers={lineNumbers || undefined}
          dangerouslySetInnerHTML={{ __html: html }} />
      ) : (
        <pre className="overflow-x-auto px-3 pb-3 font-mono text-code"><code>{code}</code></pre>
      )}
    </div>
  );
}
