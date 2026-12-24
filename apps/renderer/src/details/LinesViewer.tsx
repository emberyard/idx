import { DETAILS } from '#config';
import { Copy, Download, Search, WrapText, X } from 'lucide-react';
import { type ReactNode, useEffect, useMemo, useRef, useState } from 'react';
import { preload } from '../host/preload';
import { Linkified } from '../links/Linkified';
import { copyText } from '../lib/clipboard';
import { cn } from '../lib/cn';
import { plural } from '../lib/format';
import { Button, Check, IconButton, Input, TextLink, toast, Tooltip } from '../ui';
import { firstFailingIndex, foldFrames, isFailingLine, numberLines, selectLines, type OutLine } from './outputFacts';

export async function saveCopy(name: string, text: string): Promise<void> {
  const res = await preload().saveTextFile(name, text).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
  if (res.ok) toast({ title: DETAILS.copy.saved(res.path), tone: 'success' });
  else if (!('canceled' in res && res.canceled)) toast({ title: DETAILS.copy.saveFailed, ...('message' in res ? { description: res.message } : {}), tone: 'error' });
}

/** A line with the search text marked. */
export function Marked({ text, query }: { text: string; query: string }) {
  const q = query.trim();
  if (!q) return <Linkified text={text} />;
  const lower = text.toLowerCase();
  const needle = q.toLowerCase();
  const parts: ReactNode[] = [];
  let at = 0;
  for (let i = lower.indexOf(needle); i >= 0; i = lower.indexOf(needle, at)) {
    if (i > at) parts.push(text.slice(at, i));
    parts.push(<mark key={i} className="rounded-sm bg-selection text-inherit">{text.slice(i, i + needle.length)}</mark>);
    at = i + needle.length;
  }
  parts.push(text.slice(at));
  return <>{parts}</>;
}

function Row({ line, query, wrap, bad }: { line: OutLine; query: string; wrap: boolean; bad: boolean }) {
  return (
    <div data-line={line.no} className="flex gap-3 px-2">
      <span aria-hidden className="w-10 shrink-0 select-none text-right text-muted-foreground tabular-nums">{line.no}</span>
      <span className={cn('min-w-0 flex-1', wrap ? 'whitespace-pre-wrap wrap-anywhere' : 'whitespace-pre', bad && 'text-error-foreground')}><Marked text={line.text} query={query} />{'\u200b'}</span>
    </div>
  );
}

/**
 * Numbered text with the controls shared by an output and a plain text or log file: search (matching lines, marked), Wrap, Errors only,
 * Copy and Save a copy, stack frames folded, 2,000 lines at a time. `copyOnly` hides Save a copy (a file that exists already is not
 * saved again). Reads nothing itself: the caller gives the text.
 */
export function LinesViewer({ text, failed = false, saveAs, running = false, emptyText }: { text: string; failed?: boolean; saveAs?: string | undefined; running?: boolean; emptyText?: string }) {
  const [query, setQuery] = useState('');
  const [wrap, setWrap] = useState(true);
  const [errorsOnly, setErrorsOnly] = useState(false);
  const [pages, setPages] = useState(1);
  const [frames, setFrames] = useState<ReadonlySet<number>>(new Set());
  const { lines, omittedChars } = useMemo(() => numberLines(text), [text]);
  const filtering = query.trim() !== '' || errorsOnly;
  const picked = useMemo(() => selectLines(lines, query, errorsOnly), [lines, query, errorsOnly]);
  const rows = useMemo(() => (filtering ? picked.map((line) => ({ kind: 'line' as const, line })) : foldFrames(picked)), [picked, filtering]);
  const shown = rows.slice(0, pages * DETAILS.outputPageLines);
  const hidden = rows.length - shown.length;
  // ticket 1899: a failed result opens at its error: once, not while it still runs; an error past the first page stays where it is.
  const box = useRef<HTMLDivElement>(null);
  const jumped = useRef(false);
  useEffect(() => {
    if (jumped.current || running || !failed || filtering || text === '') return;
    jumped.current = true;
    const at = lines[firstFailingIndex(lines.map((l) => l.text))];
    const row = at ? box.current?.querySelector<HTMLElement>(`[data-line="${at.no}"]`) : null;
    if (!row) return;
    // Only the nearest scrolling box moves (scrollIntoView would move the window's hidden ones too).
    let scroller = row.parentElement;
    while (scroller && !(scroller.scrollHeight > scroller.clientHeight && /auto|scroll/.test(getComputedStyle(scroller).overflowY))) scroller = scroller.parentElement;
    if (!scroller) return;
    scroller.scrollTop += row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - (scroller.clientHeight - row.offsetHeight) / 2;
  }, [running, failed, filtering, text, lines]);
  return (
    <>
      <div className="flex min-w-0 flex-wrap items-center gap-1.5" role="toolbar" aria-label="Output controls">
        <div className="relative min-w-40 flex-1">
          <Search aria-hidden className="pointer-events-none absolute left-2 top-1/2 size-icon-sm -translate-y-1/2 text-muted-foreground" />
          <Input aria-label={DETAILS.copy.search} placeholder={DETAILS.copy.searchPlaceholder} value={query} onChange={(e) => { setQuery(e.target.value); setPages(1); }} className="pl-8 pr-8" />
          {query ? <IconButton label="Clear search" size="xs" variant="quiet" className="absolute right-1 top-1/2 -translate-y-1/2" onClick={() => setQuery('')}><X /></IconButton> : null}
        </div>
        <Tooltip label={DETAILS.copy.wrap}><IconButton label={DETAILS.copy.wrap} size="sm" variant="quiet" aria-pressed={wrap} onClick={() => setWrap(!wrap)}><WrapText /></IconButton></Tooltip>
        <label className="flex h-control-sm cursor-pointer select-none items-center gap-1.5 rounded-md px-1.5 text-xs text-muted-foreground hover:text-foreground">
          <Check aria-label={DETAILS.copy.errorsOnly} checked={errorsOnly} onChange={(e) => { setErrorsOnly(e.target.checked); setPages(1); }} className="size-auto" />{DETAILS.copy.errorsOnly}
        </label>
        <Tooltip label={DETAILS.copy.copyOutput}><IconButton label={DETAILS.copy.copyOutput} size="sm" variant="quiet" disabled={text === ''} onClick={() => void copyText(text, 'the text')}><Copy /></IconButton></Tooltip>
        {saveAs ? <Tooltip label={DETAILS.copy.saveCopy}><IconButton label={DETAILS.copy.saveCopy} size="sm" variant="quiet" disabled={text === ''} onClick={() => void saveCopy(saveAs, text)}><Download /></IconButton></Tooltip> : null}
      </div>
      {filtering ? <p data-testid="output-matches" className="text-xs text-muted-foreground tabular-nums">{picked.length === 0 ? DETAILS.copy.noMatches : DETAILS.copy.matches(picked.length, lines.length)}</p> : null}
      {text === '' ? <p className="text-xs text-muted-foreground">{running ? DETAILS.copy.running : emptyText ?? DETAILS.copy.noOutput}</p> : (
        <div ref={box} data-testid="output-lines" data-wrap={wrap || undefined} className={cn('max-w-full rounded-md border border-well-border bg-well py-1.5 type-code text-well-foreground', wrap ? '' : 'overflow-x-auto')}>
          {shown.map((r, i) => {
            if (r.kind === 'frames') {
              const open = frames.has(r.lines[0]!.no);
              return (
                <div key={`f${r.lines[0]!.no}`}>
                  <div className="flex items-center gap-3 px-2 py-0.5">
                    <span aria-hidden className="w-10 shrink-0 text-right text-muted-foreground tabular-nums select-none">{r.lines[0]!.no}</span>
                    <TextLink data-frames aria-expanded={open} onClick={() => setFrames((s) => { const n = new Set(s); if (open) n.delete(r.lines[0]!.no); else n.add(r.lines[0]!.no); return n; })}>
                      {open ? 'Hide' : 'Show'} {DETAILS.copy.frames(r.lines.length)}
                    </TextLink>
                  </div>
                  {open ? r.lines.map((l) => <Row key={l.no} line={l} query={query} wrap={wrap} bad={false} />) : null}
                </div>
              );
            }
            return <Row key={`${r.line.no}-${i}`} line={r.line} query={query} wrap={wrap} bad={failed && isFailingLine(r.line.text)} />;
          })}
          {hidden > 0 ? (
            <div className="px-2 pt-1">
              <Button size="xs" variant="quiet" onClick={() => setPages(pages + 1)}>{DETAILS.copy.moreLines(Math.min(hidden, DETAILS.outputPageLines))}</Button>
            </div>
          ) : null}
          {omittedChars > 0 ? <p className="px-2 pt-1 text-xs text-muted-foreground">… {plural(omittedChars, 'more character', 'more characters')} not shown</p> : null}
        </div>
      )}
    </>
  );
}
