import { OBSERVABILITY } from '#config';
import { Copy, FolderOpen, RotateCw } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { logLabel, logRowsText, parseLogText, type LogViewLine } from '@idx/protocol/log-view';
import { preload } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { formatBytes } from '../lib/format';
import { Button, Select } from '../ui';

const V = OBSERVABILITY.viewer.copy;

/** The live logs first (App, Background service, its raw output), then the rotated copies. */
function orderLogs(names: readonly string[]): string[] {
  const live = Object.keys(V.names);
  const rank = (n: string): number => { const i = live.indexOf(n); return i >= 0 ? i : live.length; };
  return [...names].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

type Read = { status: 'loading' } | { status: 'ok'; rows: LogViewLine[]; bytes: number } | { status: 'failed' };

const levelTone = (level: string | undefined): string =>
  level === 'error' || level === 'fatal' ? 'text-danger-text' : level === 'warn' ? 'text-warning-foreground' : 'text-muted-foreground';

/**
 * IDX-1419: the logs, readable inside the app. "Show logs" in Settings ▸ Diagnostics and on the background-service-stopped screen
 * open this instead of handing the logs folder to Finder, whose `.jsonl` files macOS has no app for ("There is no application set
 * to open the document"). Main reads the file (works while the background service is down), redacted, names from the logs folder
 * only; this view reads nothing itself. Show in Finder stays as the secondary way out.
 */
export function LogViewer({ initialFiles }: { initialFiles?: readonly string[] | undefined }) {
  const [files, setFiles] = useState<string[] | null>(initialFiles ? orderLogs(initialFiles) : null);
  const [name, setName] = useState<string | null>(files?.[0] ?? null);
  const [read, setRead] = useState<Read>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    if (files) return undefined;
    let alive = true;
    preload().obs.diagnostics().then(
      (d) => { if (!alive) return; const list = orderLogs(d.logs.map((l) => l.name)); setFiles(list); setName((n) => n ?? list[0] ?? null); },
      () => { if (alive) setFiles([]); },
    );
    return () => { alive = false; };
  }, [files]);

  useEffect(() => {
    if (!name) return undefined;
    let alive = true;
    setRead({ status: 'loading' });
    preload().obs.readLog(name).then(
      (r) => { if (alive) setRead(r.found ? { status: 'ok', rows: parseLogText(r.text), bytes: r.bytes } : { status: 'failed' }); },
      () => { if (alive) setRead({ status: 'failed' }); },
    );
    return () => { alive = false; };
  }, [name, attempt]);

  const options = useMemo(() => (files ?? []).map((f) => ({ id: f, label: logLabel(f), description: f })), [files]);
  const rows = read.status === 'ok' ? read.rows : [];
  // The newest lines are at the bottom: a log opens (and refreshes) at its end.
  const listRef = useRef<HTMLOListElement>(null);
  // It stays at the end when the window changes size, unless the person scrolled up to read.
  const pinned = useRef(true);
  useLayoutEffect(() => { const l = listRef.current; if (l) { l.scrollTop = l.scrollHeight; pinned.current = true; } }, [read]);
  useEffect(() => {
    const l = listRef.current;
    if (!l || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => { if (pinned.current) l.scrollTop = l.scrollHeight; });
    ro.observe(l);
    return () => ro.disconnect();
  }, [read]);

  return (
    <div data-testid="log-viewer" className="flex min-w-0 flex-col gap-2">
      <div className="flex min-w-0 flex-wrap items-center gap-2">
        <Select label={V.pick} value={name} onValueChange={setName} options={options} emptyText={V.none} size="sm" className="min-w-0 max-w-full w-64" testId="log-viewer-pick" loading={files === null} />
        <Button size="sm" variant="secondary" disabled={!name} onClick={() => setAttempt((n) => n + 1)}><RotateCw aria-hidden />{V.refresh}</Button>
        <Button size="sm" variant="quiet" disabled={rows.length === 0} onClick={() => void copyText(logRowsText(rows), 'Log')}><Copy aria-hidden />{V.copy}</Button>
        <Button size="sm" variant="quiet" onClick={() => void preload().obs.revealLogs().catch(() => {})}><FolderOpen aria-hidden />{V.finder}</Button>
      </div>
      {files !== null && files.length === 0 ? <p className="type-meta text-muted-foreground">{V.none}</p>
        : read.status === 'loading' ? <p role="status" className="type-meta text-muted-foreground">{V.loading}</p>
        : read.status === 'failed' ? <p role="alert" className="type-meta text-danger-text">{V.failed}</p>
        : rows.length === 0 ? <p className="type-meta text-muted-foreground">{V.empty}</p>
        : (
          <>
            <p className="type-meta text-muted-foreground">{V.newest(rows.length)} · {formatBytes(read.bytes)}</p>
            <ol ref={listRef} onScroll={(e) => { const l = e.currentTarget; pinned.current = l.scrollHeight - l.scrollTop - l.clientHeight < 4; }} data-testid="log-viewer-lines" aria-label={name ? logLabel(name) : V.title} tabIndex={0}
              className="max-h-[60vh] min-w-0 overflow-auto rounded-md border border-well-border bg-well py-1.5 type-code text-well-foreground">
              {rows.map((r, i) => (
                <li key={i} data-log-line className="flex min-w-0 gap-2 px-2 [overflow-wrap:anywhere]">
                  {r.time ? <span className="shrink-0 tabular-nums text-muted-foreground">{r.time}</span> : null}
                  {r.level ? <span className={`shrink-0 ${levelTone(r.level)}`}>{r.level}</span> : null}
                  {r.component ? <span className="shrink-0 text-muted-foreground">{r.component}</span> : null}
                  <span className="min-w-0 whitespace-pre-wrap">{r.message}{r.extra ? <span className="text-muted-foreground">{`  ${r.extra}`}</span> : null}</span>
                </li>
              ))}
            </ol>
          </>
        )}
    </div>
  );
}
