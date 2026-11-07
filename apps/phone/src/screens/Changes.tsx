import { useCallback, useEffect, useState } from 'react';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { FileDiff } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { usePhone } from '../store';
import { Header } from '../parts/ui';
import { Skeleton } from './Home';

const W = PHONE_WEB.copy.changes;

const A = PHONE_REMOTE.app;
const MAX = PHONE_REMOTE.results.diffLinesMax;

/** A patch cut to the lines a phone shows; `more` = how many were left for the Mac. Hunk headers stay (they say where a change is). */
export function phoneLines(patch: string, max = MAX): { lines: string[]; more: number } {
  const raw = patch.replace(/\n$/, '').split('\n');
  const hunk = raw.findIndex((l) => l.startsWith('@@'));
  // Headers look like a deleted line that starts with "-- ". Keep every line from the first hunk.
  const body = hunk >= 0 ? raw.slice(hunk) : raw.filter((l) => !l.startsWith('diff --git') && !l.startsWith('index ') && !l.startsWith('--- ') && !l.startsWith('+++ '));
  return { lines: body.slice(0, max), more: Math.max(0, body.length - max) };
}

const lineClass = (l: string): string => (l.startsWith('@@') ? 'diff-hunk' : l.startsWith('+') ? 'diff-add' : l.startsWith('-') ? 'diff-del' : '');

/** IDX-922: only well-formed file entries (an older or odd Mac answer is dropped, never thrown). */
export function filesFrom(got: unknown): FileDiff[] | null {
  if (!Array.isArray(got)) return null;
  return got.filter((f): f is FileDiff => !!f && typeof f === 'object' && typeof (f as FileDiff).path === 'string' && typeof (f as FileDiff).patch === 'string')
    .map((f) => ({ ...f, add: Number(f.add) || 0, del: Number(f.del) || 0 }));
}

/** "src/lib/" + "crop.ts": the file name is what a reader looks for; the folder is quieter and wraps. */
function PathLabel({ path }: { path: string }) {
  const i = path.lastIndexOf('/');
  // A long folder breaks after a slash, never inside a name.
  const dir = i >= 0 ? path.slice(0, i + 1).split('/').filter(Boolean) : [];
  return <span className="diff-path"><span className="diff-dir">{dir.map((d, j) => <span key={j}>{d}/<wbr /></span>)}</span><b>{i >= 0 ? path.slice(i + 1) : path}</b></span>;
}

function FileView({ f, open }: { f: FileDiff; open: boolean }) {
  const { lines, more } = f.kind === 'binary' || f.kind === 'too_large' ? { lines: [], more: 0 } : phoneLines(f.patch);
  return (
    <details className="diff-file" data-testid="diff-file" open={open}>
      <summary className="row">
        <span className="row-main"><PathLabel path={f.path} /></span>
        {f.kind === 'binary' || f.kind === 'too_large' ? <span className="diff-count notice">{f.kind === 'binary' ? PHONE_WEB.copy.changes.binary : PHONE_WEB.copy.changes.tooLarge}</span>
          : <span className="diff-count"><span className="add">+{f.add}</span> <span className="del">−{f.del}</span></span>}
      </summary>
      {f.kind === 'binary' ? <p className="muted">{A.binaryFile}</p>
        : f.kind === 'too_large' ? <p className="muted">{A.tooLargeFile}</p>
          : (
            <pre className="diff" data-testid="diff-lines"><code>{lines.map((l, i) => <span key={i} className={`line ${lineClass(l)}`}>{l || ' '}{'\n'}</span>)}</code></pre>
          )}
      {more > 0 ? <p className="muted" data-testid="diff-more">{A.moreOnMac(more)}</p> : null}
    </details>
  );
}

/** IDX-674 P0: a turn's changes, read only (the Mac's `session.diff`; reverting stays on the Mac). */
export function ChangesScreen({ id, summaryId }: { id: string; summaryId: string }) {
  const conn = useConn();
  const online = usePhone((s) => s.conn === 'online');
  const session = usePhone((s) => s.sessions[id]);
  const [files, setFiles] = useState<FileDiff[] | null>(null);
  // gone = the Mac answered that this turn's changes are not kept; failed = no usable answer (try again).
  const [problem, setProblem] = useState<'gone' | 'failed' | null>(null);
  const load = useCallback(() => {
    setProblem(null);
    void conn.call('session.diff', { sessionId: id, messageId: summaryId }).then((got) => {
      const ok = filesFrom(got);
      if (ok) setFiles(ok); else setProblem('failed');
    }, (e: unknown) => setProblem(/not ?found|gone|missing/i.test(e instanceof Error ? e.message : String(e)) ? 'gone' : 'failed'));
  }, [conn, id, summaryId]);
  useEffect(() => { if (online) load(); }, [online, load]);
  const total = files?.reduce((n, f) => ({ add: n.add + f.add, del: n.del + f.del }), { add: 0, del: 0 });
  return (
    <main className="screen screen-edge">
      <Header back title={A.changesTitle} subtitle={session?.title || GLOSSARY.newChat} />
      <section className="section">
        {files && total ? <p className="changes-total" data-testid="changes-total">{A.filesCount(files.length)} · <span className="add">+{total.add}</span> <span className="del">−{total.del}</span></p> : null}
        {problem === 'gone' ? <p className="empty" data-testid="changes-gone">{A.changesUnavailable}</p>
          : problem === 'failed' ? (
            <div className="empty-block" role="alert" data-testid="changes-failed">
              <p>{W.failed}</p>
              {!online ? <p className="notice">{W.offline}</p> : null}
              <button type="button" className="btn" data-testid="changes-retry" onClick={load} disabled={!online}>{W.retry}</button>
            </div>
          )
            : files === null ? (online ? <Skeleton label={W.loading} /> : <p className="empty" data-testid="changes-offline">{W.offline}</p>)
              : files.length === 0 ? <p className="empty">{A.noChanges}</p>
                : <div className="list" data-testid="changes">{files.map((f, i) => <FileView key={f.path} f={f} open={i < 3} />)}</div>}
        {files && files.length > 0 ? <p className="notice changes-note">{A.changesReadOnly}</p> : null}
      </section>
    </main>
  );
}
