import { MCP, OBSERVABILITY } from '#config';
import { CircleAlert, Copy, FolderOpen, RotateCw, Inbox } from 'lucide-react';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { logLabel, logRowsText, parseLogText, type LogViewLine } from '@idx/protocol/log-view';
import { preload, type LogRead } from '../host/preload';
import { copyText } from '../lib/clipboard';
import { formatBytes } from '../lib/format';
import { Button, Select, EmptyState } from '../ui';

const V = OBSERVABILITY.viewer.copy;
const MAX = OBSERVABILITY.viewer.maxLines;

/** The live logs first (App, Background service, its raw output), then the rotated copies. */
function orderLogs(names: readonly string[]): string[] {
  const live = Object.keys(V.names);
  const rank = (n: string): number => { const i = live.indexOf(n); return i >= 0 ? i : live.length; };
  return [...names].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
}

type Read = { status: 'loading' } | { status: 'ok'; rows: LogViewLine[]; bytes: number; cut: boolean } | { status: 'failed' };

/** warn and error stand out as full-contrast text, the rest muted; no colour (red and amber carry meaning elsewhere) and no bold (decoration guard). */
const levelLook = (level: string | undefined): string =>
  level === 'error' || level === 'fatal' || level === 'warn' ? 'text-foreground' : 'text-muted-foreground';

/**
 * ticket 1421: one file that is not in the app's logs folder (a worker's STATUS.log). `read` asks whoever owns the path (the host for a worker);
 * the window never names a path. There is no picker; Show in Finder reveals that file.
 */
export interface LogSource {
  /** Changes when the file changes (re-reads). */
  key: string;
  label: string;
  read(): Promise<{ found: boolean; text: string; bytes: number; cut: boolean }>;
  reveal(): void;
}

/** One read through the bridge; a bridge without `readLog` (an older preload) is a failed read, never a thrown render. */
const readLog = (name: string): Promise<LogRead> => Promise.resolve().then(() => preload().obs.readLog(name));

/**
 * ticket 1419: the logs, readable inside the app. "Show logs" in Settings ▸ Diagnostics and on the background-service-stopped screen
 * open this instead of handing the logs folder to Finder, whose `.jsonl` files macOS has no app for ("There is no application set
 * to open the document"). Main reads the file (works while the background service is down), redacted, names from the logs folder
 * only, and sends the folder's list with every read; this view reads nothing itself. Show in Finder stays as the secondary way out.
 * `onLoaded` fires after each finished read (the page can settle its scroll once the lines are in).
 */
export function LogViewer({ onLoaded, source }: { onLoaded?: (() => void) | undefined; source?: LogSource | undefined }) {
  const [files, setFiles] = useState<string[] | null>(null);
  const [name, setName] = useState<string>(OBSERVABILITY.log.mainFile);
  const [read, setRead] = useState<Read>({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const loaded = useRef(onLoaded);
  loaded.current = onLoaded;
  const src = useRef(source);
  src.current = source;
  const sourceKey = source?.key ?? null;

  useEffect(() => {
    let alive = true;
    setRead({ status: 'loading' });
    const one = src.current;
    if (one) {
      Promise.resolve().then(() => one.read()).then(
        (r) => { if (alive) { setFiles([one.label]); setRead(r.found ? { status: 'ok', rows: parseLogText(r.text), bytes: r.bytes, cut: r.cut } : { status: 'failed' }); } },
        () => { if (alive) { setFiles([one.label]); setRead({ status: 'failed' }); } },
      );
      return () => { alive = false; };
    }
    readLog(name).then(
      (r) => {
        if (!alive) return;
        const list = orderLogs(r.files ?? []);
        setFiles(list);
        // The App log is the default; when it is not there (yet), the first log that is.
        if (!r.found && list.length > 0 && !list.includes(name)) { setName(list[0]!); return; }
        setRead(r.found ? { status: 'ok', rows: parseLogText(r.text), bytes: r.bytes, cut: r.cut } : { status: 'failed' });
      },
      () => { if (alive) { setFiles((f) => f ?? []); setRead({ status: 'failed' }); } },
    );
    return () => { alive = false; };
  }, [name, attempt, sourceKey]);

  useEffect(() => { if (read.status !== 'loading') loaded.current?.(); }, [read]);

  const options = useMemo(() => (files ?? []).map((f) => ({ id: f, label: logLabel(f), description: f })), [files]);
  const rows = read.status === 'ok' ? read.rows : [];
  const whole = read.status === 'ok' && !read.cut && rows.length < MAX;

  // The newest lines are at the bottom: a log opens (and refreshes) at its end, and stays there when the window changes size
  // unless the person scrolled up to read.
  const listRef = useRef<HTMLOListElement>(null);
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
        {source ? null : <Select label={V.pick} value={files && files.length > 0 ? name : null} onValueChange={setName} options={options} emptyText={V.none} size="sm" className="min-w-0 max-w-full w-64" testId="log-viewer-pick" loading={files === null} />}
        <Button size="sm" variant="secondary" onClick={() => setAttempt((n) => n + 1)}><RotateCw aria-hidden />{V.refresh}</Button>
        <Button size="sm" variant="quiet" disabled={rows.length === 0} onClick={() => void copyText(logRowsText(rows), 'Log')}><Copy aria-hidden />{V.copy}</Button>
        <Button size="sm" variant="quiet" onClick={() => void Promise.resolve().then(() => (src.current ? src.current.reveal() : preload().obs.revealLogs())).catch(() => {})}><FolderOpen aria-hidden />{V.finder}</Button>
      </div>
      {!source && files !== null && files.length === 0 && read.status !== 'loading' ? <EmptyState compact icon={Inbox} title={V.none} />
        : read.status === 'loading' ? <p role="status" className="type-meta text-muted-foreground">{V.loading}</p>
        : read.status === 'failed' ? <p role="alert" className="flex items-center gap-1.5 type-meta text-danger-text"><CircleAlert aria-hidden className="size-icon" />{V.failed}<Button size="sm" variant="quiet" onClick={() => setAttempt((n) => n + 1)}>{MCP.copy.tryAgain}</Button></p>
        : rows.length === 0 ? <EmptyState compact icon={Inbox} title={V.empty} />
        : (
          <>
            <p className="type-meta text-muted-foreground">{whole ? V.whole(rows.length) : V.newest(rows.length)} · {formatBytes(read.bytes)}</p>
            <ol ref={listRef} onScroll={(e) => { const l = e.currentTarget; pinned.current = l.scrollHeight - l.scrollTop - l.clientHeight < 4; }}
              data-testid="log-viewer-lines" aria-label={source ? source.label : logLabel(name)} tabIndex={0}
              className="max-h-[60vh] min-w-0 overflow-auto rounded-md border border-well-border bg-well py-1.5 type-code text-well-foreground">
              {rows.map((r, i) => (
                <li key={i} data-log-line data-level={r.level} className="flex min-w-0 gap-2 px-2 [overflow-wrap:anywhere]">
                  {r.time ? <span className="shrink-0 tabular-nums text-muted-foreground">{r.time}</span> : null}
                  {r.level ? <span className={`shrink-0 ${levelLook(r.level)}`}>{r.level}</span> : null}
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
