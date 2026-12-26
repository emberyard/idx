import { DETAILS, FILE_ERRORS, FILES } from '#config';
import { VIEWER } from '@idx/protocol/config-viewer';
import { AppWindow, ArrowDown, ArrowUp, ChevronRight, Copy, FileQuestion, Search, X } from 'lucide-react';
import { preload } from '../host/preload';
import { useEffect, useMemo, useState } from 'react';
import { CodeBlock } from '../chat/CodeBlock';
import { LazyMarkdown as Markdown } from '../chat/LazyMarkdown';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { basename, fileUrl } from '../lib/fileUrl';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { extOf } from './fileKinds';
import { Button, EmptyState, IconButton, Input, Reveal, revealGroup, Tooltip, Well } from '../ui';
import { csvKey, parseCsv, sortRows } from './csv';
import { type Json, childPath, entriesOf, isContainer, matchPaths, summary } from './jsonTree';
import { LinesViewer } from './LinesViewer';
import { parseNotebook, type NbOutput } from './notebook';

const C = DETAILS.file.copy;

/**
 * ticket 1247: a file the panel does not show (or could not play): what it is and the ways to open it. Nothing opens by itself; the default app
 * opens only on a click.
 */
export function NoPreview({ abs, why, title = C.noPreviewTitle, thumbnail = false }: { abs: string; why: string; title?: string; /** ticket 1247 r2: ask the system for a first-page picture (a PDF). */ thumbnail?: boolean }) {
  // Ticket 1788: a PDF's one button names the kind of app; every other file keeps "Open in default app".
  const openLabel = thumbnail ? C.openPdf : C.openWithDefault;
  const [thumb, setThumb] = useState<string | null>(null);
  useEffect(() => {
    if (!thumbnail) return undefined;
    let live = true;
    void preload().fileThumbnail(abs).then((t) => { if (live) setThumb(t); }, () => undefined);
    return () => { live = false; };
  }, [abs, thumbnail]);
  return (
    // `my-auto` centres the card while it fits and lets it scroll from its top when it does not (justify-center would push the picture up
    // over the file's header).
    // ticket 1259 polish: the picture is the part that gives way. In a short panel it shrinks (never below a readable stub) so the Open button
    // stays on screen.
    <div data-testid="file-no-preview" className="flex min-h-0 flex-1 flex-col items-center">
      <div className="my-auto flex max-h-full min-h-0 w-full flex-col items-center gap-4 py-4">
      {thumb ? <img data-testid="file-thumbnail" src={thumb} alt={C.firstPage(basename(abs))} className="min-h-24 max-h-details-output min-w-0 max-w-full shrink rounded-md border border-well-border bg-well object-contain" /> : null}
      <EmptyState variant="page" icon={FileQuestion} title={thumb ? C.firstPageTitle : title} description={thumb ? C.firstPageWhy : why}
        // Reveal and Copy path are already in the file's Open in… menu above: the card adds the one way that is missing.
        action={<Button size="sm" variant="secondary" data-testid="open-default" onClick={() => void preload().openInEditor(abs, 'default')}><AppWindow />{openLabel}</Button>} />
      </div>
    </div>
  );
}

const CONVERTIBLE: readonly string[] = FILES.convert.extensions;

/**
 * Ticket 1788: what the picture stage draws. A HEIC / TIFF picture (which Chromium cannot draw) is first made into a PNG by the host (the Mac's own
 * converter); when that fails, one plain reason. `rel` says where the file is inside the project (the host only converts there).
 */
export function usePictureSrc(abs: string, root: string, rel: string | null, rev: string, on: boolean): { src: string | null; converted: boolean; why: string | null } {
  const client = useClient();
  const convert = on && CONVERTIBLE.includes(extOf(abs));
  const made = useAsync(() => (convert && rel ? client.call('files.convertImage', { root, path: rel }) : Promise.resolve(null)), [convert, root, rel, rev]);
  // The scheme never caches, so the address only has to differ for the picture to be read again.
  if (!convert) return { src: on ? `${fileUrl(abs)}?v=${rev}` : null, converted: false, why: null };
  if (!root || !rel) return { src: null, converted: true, why: FILE_ERRORS.convert.unsupported };
  if (made.status === 'loading' && made.data === null) return { src: null, converted: true, why: null };
  if (made.status === 'error' || made.data === null) return { src: null, converted: true, why: FILE_ERRORS.convert.failed };
  return made.data.ok ? { src: made.data.dataUrl, converted: true, why: null } : { src: null, converted: true, why: FILE_ERRORS.convert[made.data.reason] };
}

/**
 * ticket 264: an HTML file in a sandboxed frame. `sandbox=""` is the strictest setting: no scripts, no forms, no same-origin, no top
 * navigation, no popups. Relative images resolve through the app's read-only file scheme (the base tag). The app's own security policy
 * also refuses scripts and outside styles in a framed page. Ticket 1899: the viewer shows the real page (viewer/PageStage); this is for an earlier
 * version of the file and for a window that cannot hold a page.
 */
export function HtmlPreview({ text, dirUrl }: { text: string; dirUrl: string }) {
  const doc = useMemo(() => `<base href="${dirUrl.replace(/"/g, '&quot;')}/"><style>html{color-scheme:light}</style>${text}`, [text, dirUrl]);
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {/<script\b/i.test(text) ? <p data-testid="html-note" className="shrink-0 px-3 py-1.5 type-meta text-muted-foreground">{VIEWER.copy.scriptsOff}</p> : null}
      <iframe title="HTML preview" data-testid="html-frame" sandbox="" srcDoc={doc} referrerPolicy="no-referrer" className="min-h-0 w-full flex-1 border-0" />
    </div>
  );
}

/** ticket 265: a CSV / TSV as a table: sticky header, click a header to sort, the first 1,000 rows, counts. */
export function CsvPreview({ text, name, onCounts }: { text: string; name: string; /** ticket 1899: rows and columns, for the viewer's one line of facts. */ onCounts?: ((words: string) => void) | undefined }) {
  const rows = useMemo(() => parseCsv(text, csvKey(name)), [text, name]);
  const [sort, setSort] = useState<{ col: number; dir: 'asc' | 'desc' } | null>(null);
  const [head = [], ...body] = rows;
  const cols = Math.max(head.length, ...body.slice(0, DETAILS.file.csvMaxRows).map((r) => r.length));
  const words = C.csvCounts(body.length, cols);
  useEffect(() => onCounts?.(words), [words, onCounts]);
  if (rows.length === 0) return <p className="p-3 text-xs text-muted-foreground">{C.csvEmpty}</p>;
  const sorted = sort ? sortRows(body, sort.col, sort.dir) : body;
  const shown = sorted.slice(0, DETAILS.file.csvMaxRows);
  const toggle = (col: number) => setSort((s) => (s?.col !== col ? { col, dir: 'asc' } : s.dir === 'asc' ? { col, dir: 'desc' } : null));
  return (
    <div className="flex min-h-0 min-w-0 flex-1 flex-col">
      {body.length > shown.length ? <p data-testid="csv-counts" className="shrink-0 px-3 py-1.5 type-meta text-muted-foreground tabular-nums">{C.csvShown(shown.length, body.length)}</p> : null}
      <div data-viewer-scroll className="min-h-0 flex-1 overflow-auto">
        <table data-testid="csv-table" className="w-max min-w-full border-separate border-spacing-0 text-left text-xs">
          <thead>
            <tr>
              <th aria-hidden className="sticky top-0 layer-sticky border-b border-well-border bg-muted px-2 py-1 text-right font-normal text-muted-foreground tabular-nums">#</th>
              {Array.from({ length: cols }, (_, c) => {
                const state = sort?.col === c ? sort.dir : null;
                return (
                  <th key={c} aria-sort={state === 'asc' ? 'ascending' : state === 'desc' ? 'descending' : 'none'} className="sticky top-0 layer-sticky border-b border-well-border bg-muted p-0 font-medium">
                    <button type="button" aria-label={C.sortBy(head[c] || `Column ${c + 1}`)} onClick={() => toggle(c)}
                      className="flex w-full items-center gap-1 px-2 py-1 text-left state-fill focus-ring">
                      <span className="truncate">{head[c] || `Column ${c + 1}`}</span>
                      {state === 'asc' ? <ArrowUp aria-hidden className="size-icon-sm shrink-0" /> : state === 'desc' ? <ArrowDown aria-hidden className="size-icon-sm shrink-0" /> : null}
                    </button>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={i} className="state-fill">
                <td className="border-b border-well-border/60 px-2 py-0.5 text-right text-muted-foreground tabular-nums">{i + 1}</td>
                {Array.from({ length: cols }, (_, c) => <td key={c} title={r[c]} className="max-w-details-cell truncate border-b border-well-border/60 px-2 py-0.5">{r[c] ?? ''}</td>)}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function Primitive({ v, query }: { v: Json; query: string }) {
  const [long, setLong] = useState(false);
  if (typeof v === 'string') {
    const cut = !long && v.length > DETAILS.file.jsonStringMax;
    const shown = cut ? `${v.slice(0, DETAILS.file.jsonStringMax)}…` : v;
    return (
      <span className="min-w-0 break-words text-foreground">
        &quot;<Hit text={shown} query={query} />&quot;
        {v.length > DETAILS.file.jsonStringMax ? <button type="button" onClick={() => setLong(!long)} className="ml-1 text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">{long ? 'less' : 'more'}</button> : null}
      </span>
    );
  }
  return <span className={cn('tabular-nums', v === null ? 'text-muted-foreground' : typeof v === 'boolean' ? 'text-foreground' : 'text-foreground')}><Hit text={String(v)} query={query} /></span>;
}

function Hit({ text, query }: { text: string; query: string }) {
  const q = query.trim().toLowerCase();
  if (!q) return <>{text}</>;
  const i = text.toLowerCase().indexOf(q);
  if (i < 0) return <>{text}</>;
  return <>{text.slice(0, i)}<mark className="rounded-sm bg-selection text-inherit">{text.slice(i, i + q.length)}</mark>{text.slice(i + q.length)}</>;
}

function JsonNode({ k, v, path, depth, openDepth, query, hits }: { k: string | number | null; v: Json; path: string; depth: number; openDepth: number; query: string; hits: ReadonlySet<string> | null }) {
  const container = isContainer(v);
  const [open, setOpen] = useState(depth < openDepth);
  const [shown, setShown] = useState<number>(DETAILS.file.jsonPageSize);
  const forced = hits !== null && hits.has(path);
  const isOpen = container && (hits !== null ? forced : open);
  const kids = container && isOpen ? entriesOf(v).filter(([ck]) => hits === null || hits.has(childPath(path, ck))) : [];
  return (
    <li data-json-path={path} className="min-w-0">
      <div {...revealGroup()} className="flex min-w-0 items-start gap-1 py-0.5">
        {container ? (
          <button type="button" aria-expanded={isOpen} aria-label={`${isOpen ? 'Collapse' : 'Expand'} ${path}`} onClick={() => setOpen(!open)}
            className="mt-0.5 grid size-icon shrink-0 place-items-center rounded-sm text-muted-foreground hover:text-foreground focus-ring">
            <ChevronRight aria-hidden className={cn('size-icon-sm transition-quick', isOpen && 'rotate-90')} />
          </button>
        ) : <span aria-hidden className="size-icon shrink-0" />}
        <span className="min-w-0 flex-1 break-words">
          {k !== null ? <span className="text-foreground"><Hit text={String(k)} query={query} /><span className="text-muted-foreground">: </span></span> : null}
          {container ? <span className="text-muted-foreground tabular-nums">{summary(v)}</span> : <Primitive v={v} query={query} />}
        </span>
        {/* ticket 1341: the kit hover reveal (shown on hover or focus inside the row, leave delay); it keeps its box, so nothing moves. */}
        <Reveal className="flex shrink-0"><IconButton label={C.jsonCopyPath(path)} size="xs" variant="ghost-muted" onClick={() => void copyText(path, 'the path')}><Copy /></IconButton></Reveal>
      </div>
      {isOpen ? (
        <ul className="ml-2 border-l border-well-border pl-2">
          {kids.slice(0, shown).map(([ck, cv]) => <JsonNode key={String(ck)} k={ck} v={cv} path={childPath(path, ck)} depth={depth + 1} openDepth={openDepth} query={query} hits={hits} />)}
          {kids.length > shown ? <li><Button size="xs" variant="ghost-muted" onClick={() => setShown(shown + DETAILS.file.jsonPageSize)}>{C.jsonMore(Math.min(DETAILS.file.jsonPageSize, kids.length - shown))}</Button></li> : null}
        </ul>
      ) : null}
    </li>
  );
}

/** ticket 265: JSON as a collapsible tree: search keys and values (matching branches only, open), copy a node's path. */
export function JsonPreview({ text }: { text: string }) {
  const parsed = useMemo<{ ok: true; value: Json } | { ok: false }>(() => { try { return { ok: true, value: JSON.parse(text) as Json }; } catch { return { ok: false }; } }, [text]);
  const [query, setQuery] = useState('');
  const [mode, setMode] = useState<{ depth: number; nonce: number }>({ depth: 2, nonce: 0 });
  const hits = useMemo(() => (parsed.ok && query.trim() ? matchPaths(parsed.value, query) : null), [parsed, query]);
  if (!parsed.ok) return <><p className="text-xs text-muted-foreground">{C.jsonInvalid}</p><LinesViewer text={text} /></>;
  return (
    <div className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-1.5">
        <div className="relative min-w-40 flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-2 top-1/2 size-icon-sm -translate-y-1/2 text-muted-foreground" />
          <Input aria-label={C.jsonSearch} placeholder={DETAILS.copy.searchPlaceholder} value={query} onChange={(e) => setQuery(e.target.value)} className="pl-8 pr-8" />
          {query ? <IconButton label="Clear search" size="xs" variant="ghost-muted" className="absolute right-1 top-1/2 -translate-y-1/2" onClick={() => setQuery('')}><X /></IconButton> : null}
        </div>
        <Button size="xs" variant="ghost-muted" onClick={() => setMode({ depth: Number.MAX_SAFE_INTEGER, nonce: mode.nonce + 1 })}>{C.expandAll}</Button>
        <Button size="xs" variant="ghost-muted" onClick={() => setMode({ depth: 0, nonce: mode.nonce + 1 })}>{C.collapseAll}</Button>
      </div>
      {hits !== null && hits.size === 0 ? <p data-testid="json-none" className="text-xs text-muted-foreground">{C.jsonEmpty}</p> : (
        <Well as="ul" data-testid="json-tree" key={mode.nonce}>
          <JsonNode k={null} v={parsed.value} path="$" depth={0} openDepth={mode.depth} query={query} hits={hits} />
        </Well>
      )}
    </div>
  );
}

function NbOut({ o }: { o: NbOutput }) {
  const [all, setAll] = useState(false);
  if (o.kind === 'image') {
    const src = o.mime === 'image/svg+xml' ? `data:${o.mime};utf8,${encodeURIComponent(o.data)}` : `data:${o.mime};base64,${o.data}`;
    return <img src={src} alt="Cell output" className="max-h-details-output max-w-full object-contain" />;
  }
  if (o.kind === 'markdown') return <div className="text-sm"><Markdown text={o.text} /></div>;
  if (o.kind === 'skipped') return <p className="text-xs text-muted-foreground">{C.notebookSkipped(o.mime)}</p>;
  const lines = o.text.replace(/\n$/, '').split('\n');
  const cut = !all && lines.length > DETAILS.file.notebookOutputLines;
  const shown = cut ? lines.slice(0, DETAILS.file.notebookOutputLines).join('\n') : lines.join('\n');
  return (
    <div>
      <Well as="pre" className={cn('overflow-x-auto whitespace-pre-wrap wrap-anywhere', o.kind === 'error' || o.stream === 'stderr' ? 'text-danger-text' : 'text-well-foreground')}>{shown}</Well>
      {lines.length > DETAILS.file.notebookOutputLines ? <Button size="xs" variant="ghost-muted" className="mt-1" aria-expanded={all} onClick={() => setAll(!all)}>{all ? 'Show fewer lines' : `Show ${(lines.length - DETAILS.file.notebookOutputLines).toLocaleString('en-US')} more lines`}</Button> : null}
    </div>
  );
}

/** ticket 266: a notebook, read only: markdown rendered, code with its text and image outputs, in order. Nothing runs. */
export function NotebookPreview({ text }: { text: string }) {
  const nb = useMemo(() => parseNotebook(text), [text]);
  if (!nb) return <><p className="text-xs text-muted-foreground">{C.notebookInvalid}</p><LinesViewer text={text} /></>;
  return (
    <div data-testid="notebook" className="flex min-w-0 flex-col gap-3">
      <p className="text-xs text-muted-foreground">{C.notebookCells(nb.cells.length)} · {C.notebookNote}</p>
      {nb.cells.map((c, i) => (
        <section key={i} data-cell={c.type} className="flex min-w-0 flex-col gap-1.5">
          {c.type === 'markdown' ? <div className="text-sm"><Markdown text={c.source} /></div> : (
            <>
              <div className="flex min-w-0 gap-2">
                <span aria-hidden className="w-10 shrink-0 pt-2 text-right type-meta text-muted-foreground tabular-nums">{c.type === 'code' ? `[${c.count ?? ' '}]` : ''}</span>
                <div className="min-w-0 flex-1"><CodeBlock code={c.source} lang={c.type === 'code' ? nb.language : 'text'} /></div>
              </div>
              {c.outputs.length > 0 ? <div className="ml-12 flex min-w-0 flex-col gap-1.5">{c.outputs.map((o, j) => <NbOut key={j} o={o} />)}</div> : null}
            </>
          )}
        </section>
      ))}
    </div>
  );
}
