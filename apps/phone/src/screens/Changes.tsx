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
  const all = patch.replace(/\n$/, '').split('\n').filter((l) => !l.startsWith('diff --git') && !l.startsWith('index ') && !l.startsWith('--- ') && !l.startsWith('+++ '));
  return { lines: all.slice(0, max), more: Math.max(0, all.length - max) };
}

/** One drawn line of a diff: the sign and code, and the line number it has in the file (the new number; a deleted line shows its old number). */
export interface DiffRow { kind: 'hunk' | 'add' | 'del' | 'ctx'; text: string; no: number | null }

/**
 * IDX-1180: numbers the lines of a patch from its hunk headers ("@@ -12,6 +14,9 @@"). A line you cannot place (no header before it, as in a
 * patch cut for a phone) carries no number rather than a wrong one.
 */
export function numberLines(lines: readonly string[]): DiffRow[] {
  let oldNo: number | null = null;
  let newNo: number | null = null;
  return lines.map((text): DiffRow => {
    if (text.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
      oldNo = m ? Number(m[1]) : null;
      newNo = m ? Number(m[2]) : null;
      return { kind: 'hunk', text, no: null };
    }
    if (text.startsWith('+')) { const no = newNo; if (newNo !== null) newNo++; return { kind: 'add', text, no }; }
    if (text.startsWith('-')) { const no = oldNo; if (oldNo !== null) oldNo++; return { kind: 'del', text, no }; }
    const no = newNo;
    if (newNo !== null) newNo++;
    if (oldNo !== null) oldNo++;
    return { kind: 'ctx', text, no };
  });
}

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
            <div className="diff-scroll" data-testid="diff-scroll" tabIndex={0} role="region" aria-label={f.path}>
              <pre className="diff" data-testid="diff-lines"><code>{numberLines(lines).map((l, i) => (
                <span key={i} className={`line diff-${l.kind}`}><span className="ln" aria-hidden>{l.no ?? ''}</span><span className="lt">{l.text || ' '}</span>{'\n'}</span>
              ))}</code></pre>
            </div>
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
              <button type="button" className="btn" onClick={load} disabled={!online}>{W.retry}</button>
            </div>
          )
            : files === null ? (online ? <Skeleton label={W.loading} /> : <p className="empty" data-testid="changes-offline">{W.offline}</p>)
              : files.length === 0 ? <p className="empty">{A.noChanges}</p>
                : <div className="list list-clip" data-testid="changes">{files.map((f, i) => <FileView key={f.path} f={f} open={i < 3} />)}</div>}
        <p className="notice changes-note">{A.changesReadOnly}</p>
      </section>
    </main>
  );
}
