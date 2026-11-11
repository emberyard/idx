import { useCallback, useEffect, useState } from 'react';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { filesFrom, numberLines, phoneLines } from '@idx/phone-core';
import type { FileDiff } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { usePhone } from '../store';
import { Header } from '../parts/ui';
import { Skeleton } from './Home';
import { Button, EmptyBlock, EmptyState, Notice, RowMain, RowSummary } from '../kit';

const W = PHONE_WEB.copy.changes;

const A = PHONE_REMOTE.app;

export { filesFrom, numberLines, phoneLines, type DiffRow } from '@idx/phone-core';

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
      <RowSummary>
        <RowMain><PathLabel path={f.path} /></RowMain>
        {f.kind === 'binary' || f.kind === 'too_large' ? <Notice as="span" className="diff-count">{f.kind === 'binary' ? PHONE_WEB.copy.changes.binary : PHONE_WEB.copy.changes.tooLarge}</Notice>
          : <span className="diff-count"><span className="add">+{f.add}</span> <span className="del">−{f.del}</span></span>}
      </RowSummary>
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
        {problem === 'gone' ? <EmptyState data-testid="changes-gone">{A.changesUnavailable}</EmptyState>
          : problem === 'failed' ? (
            <EmptyBlock role="alert" data-testid="changes-failed">
              <p>{W.failed}</p>
              <Button onClick={load} disabled={!online}>{W.retry}</Button>
            </EmptyBlock>
          )
            : files === null ? (online ? <Skeleton label={W.loading} /> : <EmptyState data-testid="changes-offline">{W.offline}</EmptyState>)
              : files.length === 0 ? <EmptyState>{A.noChanges}</EmptyState>
                : <div className="list list-clip" data-testid="changes">{files.map((f, i) => <FileView key={f.path} f={f} open={i < 3} />)}</div>}
        <Notice className="changes-note">{A.changesReadOnly}</Notice>
      </section>
    </main>
  );
}
