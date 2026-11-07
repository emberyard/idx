import { ANSWER_MARKUP } from '#config';
import { useEffect, useId, useState } from 'react';
import { useTheme } from '../theme/theme';
import { CodeBlock } from './CodeBlock';

type Drawn = { svg: string; w: number; h: number };

/** One renderer for the whole window, loaded the first time a diagram fence appears. No fonts or images are fetched. */
let mermaidReady: Promise<typeof import('mermaid').default> | null = null;
let queue: Promise<unknown> = Promise.resolve();

function loadMermaid() {
  mermaidReady ??= import('mermaid').then((mod) => {
    const mermaid = mod.default;
    mermaid.initialize({
      startOnLoad: false,
      securityLevel: 'strict',
      suppressErrorRendering: true,
      htmlLabels: false,
      fontFamily: 'inherit',
    });
    return mermaid;
  });
  return mermaidReady;
}

function viewBox(svg: string): { w: number; h: number } {
  const m = /viewBox="\s*[-\d.]+\s+[-\d.]+\s+([\d.]+)\s+([\d.]+)"/.exec(svg);
  const w = Number(m?.[1] ?? 0);
  const h = Number(m?.[2] ?? 0);
  return { w: w > 0 ? w : ANSWER_MARKUP.fallbackWidth, h: h > 0 ? h : ANSWER_MARKUP.fallbackHeight };
}

/**
 * ticket 801: a mermaid fence drawn as a diagram. The picture sits in a frame with no scripts, so a diagram cannot
 * run code in the chat. A bad diagram, or a renderer that throws, stays the code block.
 */
export function MermaidBlock({ code }: { code: string }) {
  const rawId = useId().replace(/[^a-zA-Z0-9]/g, '');
  const theme = useTheme((s) => s.resolved);
  const [drawn, setDrawn] = useState<Drawn | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setDrawn(null);
    setFailed(false);
    const job = queue.then(async () => {
      const mermaid = await loadMermaid();
      mermaid.initialize({
        startOnLoad: false,
        securityLevel: 'strict',
        suppressErrorRendering: true,
        htmlLabels: false,
        fontFamily: 'inherit',
        theme: theme === 'dark' ? 'dark' : 'default',
      });
      const id = `diagram${rawId}${Math.random().toString(ANSWER_MARKUP.idRadix).slice(ANSWER_MARKUP.idSliceFrom, ANSWER_MARKUP.idSliceTo)}`;
      const { svg } = await mermaid.render(id, code);
      return { svg, ...viewBox(svg) };
    });
    queue = job.then(() => undefined, () => undefined);
    job.then(
      (next) => { if (live) setDrawn(next); },
      () => { if (live) setFailed(true); },
    );
    return () => { live = false; };
  }, [code, rawId, theme]);
  if (!drawn || failed) return <CodeBlock code={code} lang={ANSWER_MARKUP.diagramLang} foldLong />;
  const doc = `<!doctype html><html><head><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block;max-width:100%;height:auto}</style></head><body>${drawn.svg}</body></html>`;
  return (
    <div data-block data-diagram data-testid="diagram" role="img" aria-label={ANSWER_MARKUP.copy.diagram} className="max-w-full overflow-x-auto rounded-md border border-border bg-card">
      <iframe title={ANSWER_MARKUP.copy.diagram} sandbox="" srcDoc={doc} className="block w-full min-h-16 border-0 bg-transparent" style={{ aspectRatio: `${drawn.w} / ${drawn.h}` }} />
    </div>
  );
}
