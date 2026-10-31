import { useEffect, useState } from 'react';
import { GLOSSARY, PHONE_REMOTE } from '@idx/protocol/config';
import type { FileDiff } from '@idx/protocol/schemas';
import { useConn } from '../app';
import { usePhone } from '../store';
import { Header } from '../parts/ui';

const A = PHONE_REMOTE.app;
const MAX = PHONE_REMOTE.results.diffLinesMax;

/** A patch cut to the lines a phone shows; `more` = how many were left for the Mac. Hunk headers stay (they say where a change is). */
export function phoneLines(patch: string, max = MAX): { lines: string[]; more: number } {
  const all = patch.replace(/\n$/, '').split('\n').filter((l) => !l.startsWith('diff --git') && !l.startsWith('index ') && !l.startsWith('--- ') && !l.startsWith('+++ '));
  return { lines: all.slice(0, max), more: Math.max(0, all.length - max) };
}

const lineClass = (l: string): string => (l.startsWith('@@') ? 'diff-hunk' : l.startsWith('+') ? 'diff-add' : l.startsWith('-') ? 'diff-del' : '');

function FileView({ f }: { f: FileDiff }) {
  const { lines, more } = f.kind === 'binary' || f.kind === 'too_large' ? { lines: [], more: 0 } : phoneLines(f.patch);
  return (
    <details className="diff-file" data-testid="diff-file">
      <summary className="row">
        <span className="row-main"><span className="row-title diff-path">{f.path}</span></span>
        <span className="notice">+{f.add} −{f.del}</span>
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
  const [gone, setGone] = useState(false);
  useEffect(() => {
    if (!online) return;
    void conn.call('session.diff', { sessionId: id, messageId: summaryId }).then(setFiles, () => setGone(true));
  }, [conn, id, summaryId, online]);
  return (
    <main className="screen">
      <Header back title={A.changesTitle} subtitle={session?.title || GLOSSARY.newChat} />
      <section className="section">
        <p className="muted">{A.changesReadOnly}</p>
        {gone ? <p className="empty" data-testid="changes-gone">{A.changesUnavailable}</p>
          : files === null ? null
            : files.length === 0 ? <p className="empty">{A.noChanges}</p>
              : <div className="list" data-testid="changes">{files.map((f) => <FileView key={f.path} f={f} />)}</div>}
      </section>
    </main>
  );
}
