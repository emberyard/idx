import { useEffect, useState } from 'react';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { ChatResult } from '@idx/protocol/schemas';
import { detailsOf } from '@idx/phone-core';
import { hrefOf, useConn } from '../app';
import { Button, ButtonLink, Notice, Segmented, Sheet, SheetSub } from '../kit';

const D = PHONE_WEB.copy.details;
type Tab = 'changed' | 'outputs';

/** A long path is cut from the left so the file name stays visible (the mock): the text is reversed in the box with a left-to-right mark. */
function PathCell({ path }: { path: string }) {
  return <span className="det-path" title={path}><bdi>{path}</bdi></span>;
}

/**
 * IDX-1592 (phone mock area 5): a read-only bottom sheet from the chat header. Reads only `session.result` (with its detail), which the phone
 * may already call; "Open in Changes" goes to the existing read-only diff. Undo, revert and edits stay on the Mac and the sheet says so.
 */
export function DetailsSheet({ id, online, onClose }: { id: string; online: boolean; onClose: () => void }) {
  const conn = useConn();
  const [tab, setTab] = useState<Tab>('changed');
  const [result, setResult] = useState<ChatResult | null | undefined>(undefined);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!online) return undefined;
    let alive = true;
    conn.call('session.result', { id, detail: true }).then((r) => { if (alive) setResult(r ?? null); }, () => { if (alive) setFailed(true); });
    return () => { alive = false; };
  }, [conn, id, online]);
  const v = detailsOf(result ?? null);
  const outputs = v.pictures.length + v.checks.length;
  return (
    <Sheet variant="action" group onClose={onClose} aria-labelledby="details-title" data-testid="details-sheet">
      <div className="det-head"><span className="pick-label" id="details-title" data-sheet-title>{D.title}</span><Notice as="span">{D.readOnly}</Notice></div>
      <Segmented<Tab> label={D.title} value={tab} onChange={setTab} testId={(t) => `details-tab-${t}`}
        options={[{ id: 'changed', label: D.changed(v.files.length + v.hiddenFiles) }, { id: 'outputs', label: D.outputs(outputs) }]} />
      <div className="det-body">
        {!online ? <Notice>{PHONE_WEB.copy.changes.offline}</Notice>
          : failed ? <Notice role="status">{D.failed}</Notice>
            : result === undefined ? <Notice>{D.loading}</Notice>
              : tab === 'changed' ? (
                v.files.length === 0 ? <Notice data-testid="details-empty">{D.noChanges}</Notice> : (
                  <ul className="det-files" data-testid="details-files">
                    {v.files.map((f) => (
                      <li key={f.path} className="det-file"><PathCell path={f.path} /><span className="diff-count"><span className="add">+{f.add}</span> <span className="del">−{f.del}</span></span></li>
                    ))}
                    {v.hiddenFiles > 0 ? <li><Notice>{D.moreOnMac(v.hiddenFiles)}</Notice></li> : null}
                  </ul>
                )
              ) : outputs === 0 ? <Notice data-testid="details-empty">{D.noOutputs}</Notice> : (
                <div data-testid="details-outputs">
                  {v.pictures.length > 0 ? <><h3 className="det-sub">{D.pictures}</h3><ul className="det-files">{v.pictures.map((p) => <li key={p} className="det-file"><PathCell path={p} /></li>)}</ul></> : null}
                  {v.checks.length > 0 ? <><h3 className="det-sub">{D.checks}</h3><ul className="det-files">{v.checks.map((c) => <li key={c.id} className="det-file"><span className="det-path">{c.label}</span><span aria-hidden>{c.ok === null ? '–' : c.ok ? '✓' : '✗'}</span></li>)}</ul></> : null}
                </div>
              )}
      </div>
      {v.canOpenChanges && result ? (
        <ButtonLink variant="primary" wide data-testid="details-open-changes" href={hrefOf({ name: 'changes', id, summaryId: result.summaryId! })} onClick={onClose}>{D.openInChanges}</ButtonLink>
      ) : <Button onClick={onClose}>{D.close}</Button>}
      <SheetSub data-testid="details-mac-note">{D.macOnly}</SheetSub>
    </Sheet>
  );
}
