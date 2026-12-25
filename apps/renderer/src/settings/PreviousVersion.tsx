import { errorMessage } from '../lib/useAsync';
import { ROLLBACK } from '#config';
import { Download } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { preload, type RollbackInfo, type RollbackProgress } from '../host/preload';
import type { RollbackLosses } from '@idx/protocol/schemas';
import { compactTime } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, Tooltip } from '../ui';
import { SettingRow } from './row';

type Ready = Extract<RollbackInfo, { state: 'ready' }>;

/**
 * ticket 708 Settings ▸ About ▸ Install previous version. Main reads the updater's feed and the data folder; the confirm
 * (severity danger, Cancel focused) says whether the backup is put back and lists what is lost (from the host:
 * chats started since that backup, chats written to since). Words: `ROLLBACK.copy`.
 */
export function PreviousVersion() {
  const C = ROLLBACK.copy;
  const info = useAsync(() => preload().rollback.info(), []);
  const [confirming, setConfirming] = useState(false);
  const [fallback, setFallback] = useState<string | null>(null);
  const [progress, setProgress] = useState<RollbackProgress>({ phase: 'idle' });
  useEffect(() => preload().rollback.onProgress(setProgress), []);
  const data = info.data;
  const description = !data ? C.checking : data.state === 'unavailable' ? data.message : describe(data);
  const ready = data?.state === 'ready' ? data : null;
  const blocked = ready !== null && (ready.restore.kind === 'no-backup' || ready.restore.kind === 'unknown');
  const busy = progress.phase === 'downloading' || progress.phase === 'installing';
  const long = ready !== null && ready.restore.kind === 'no-backup' ? C.noBackup(ready.target.version) : ready !== null && ready.restore.kind === 'unknown' ? C.unknownSchema(ready.target.version) : undefined;
  return (
    <>
      <div data-testid="rollback-description">
        <SettingRow label={C.row} help={busy ? progressText(progress) : description} more={long}>
          {ready ? (
            <Button size="sm" variant="secondary" data-testid="rollback-open" disabled={blocked || busy} onClick={() => setConfirming(true)}>{C.button(ready.target.version)}</Button>
          ) : null}
        </SettingRow>
      </div>
      {ready && (fallback !== null || (blocked && ready.restore.kind === 'unknown')) ? <Fallback info={ready} reason={fallback} /> : null}
      {ready && confirming ? (
        <ConfirmRollback info={ready} onClose={() => setConfirming(false)} onFallback={(why) => { setConfirming(false); setFallback(why); }} />
      ) : null}
    </>
  );
}

function describe(d: Ready): string {
  const C = ROLLBACK.copy;
  const head = C.describe(d.target.version, d.target.date ?? '');
  if (d.restore.kind === 'no-backup') return C.noBackupShort(d.target.version);
  if (d.restore.kind === 'unknown') return C.unknownSchemaShort(d.target.version);
  return head;
}

function progressText(p: RollbackProgress): string {
  if (p.phase === 'downloading') return ROLLBACK.copy.downloading(p.version, p.percent);
  if (p.phase === 'installing') return ROLLBACK.copy.installing(p.version);
  return '';
}

function ConfirmRollback({ info, onClose, onFallback }: { info: Ready; onClose: () => void; onFallback: (why: string) => void }) {
  const C = ROLLBACK.copy;
  const client = useClient();
  const cancel = useRef<HTMLButtonElement>(null);
  const v = info.target.version;
  const restore = info.restore.kind === 'required' ? info.restore.backup : null;
  const [losses, setLosses] = useState<RollbackLosses | null | 'failed'>(restore ? null : { chatsStarted: 0, chatsWithNewMessages: 0, titles: [] });
  const [error, setError] = useState<string | null>(null);
  const [installing, setInstalling] = useState(false);
  useEffect(() => {
    if (!restore) return;
    client.call('rollback.losses', { since: restore.createdAt }).then(setLosses, () => setLosses('failed'));
  }, [client, restore]);
  const go = async (): Promise<void> => {
    if (!info.viaUpdater) { onFallback(''); return; }
    if (installing) return;
    setInstalling(true);
    try {
      const r = await preload().rollback.install(v);
      if (r.ok || r.cancelled) { onClose(); return; }
      if (r.fallback) onFallback(r.message); else setError(r.message);
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setInstalling(false);
    }
  };
  const when = restore ? compactTime(restore.createdAt, Date.now()) : '';
  return (
    <Dialog open onOpenChange={(o) => { if (!o) onClose(); }} severity="danger" title={C.title(v)} description={restore ? C.restore(v, when) : C.noRestore(v)} initialFocusRef={cancel}>
      <div data-testid="rollback-confirm" className="flex flex-col gap-3 p-4">
        {restore ? (
          <section aria-label={C.lostHeading} className="flex flex-col gap-1 rounded-lg border border-border bg-well p-3 text-sm text-well-foreground">
            <h3 className="group-label">{C.lostHeading}</h3>
            {losses === null ? <p className="text-xs">…</p> : losses === 'failed' ? <p className="text-xs">{C.lostUnknown}</p> : (
              <ul data-testid="rollback-losses" className="flex flex-col gap-0.5 text-xs">
                {losses.chatsStarted + losses.chatsWithNewMessages === 0 ? <li>{C.lostNothing}</li> : null}
                {losses.chatsStarted > 0 ? <li>{C.lostChats(losses.chatsStarted)}</li> : null}
                {losses.chatsWithNewMessages > 0 ? <li>{C.lostMessages(losses.chatsWithNewMessages)}</li> : null}
                {losses.titles.map((t) => <Tooltip key={t} bare label={t}><li className="truncate pl-3">{t}</li></Tooltip>)}
                <li>{C.lostSettings}</li>
              </ul>
            )}
            <p className="text-xs text-muted-foreground">{C.keptAside(restore.name)}</p>
          </section>
        ) : null}
        {error ? <p role="alert" className="text-xs text-error-foreground">{error}</p> : null}
        <div className="flex justify-end gap-2">
          <Button ref={cancel} variant="secondary" data-dialog-cancel onClick={onClose}>{C.cancel}</Button>
          <Button variant="danger" solid data-testid="rollback-confirm-button" disabled={losses === null || installing} onClick={() => void go()}>{C.confirm(v)}</Button>
        </div>
      </div>
    </Dialog>
  );
}

/** The plain fallback: the DMG in the browser, then a guided restore that quits (the person installs the DMG by hand). */
function Fallback({ info, reason }: { info: Ready; reason: string | null }) {
  const C = ROLLBACK.copy;
  const v = info.target.version;
  const canRestore = info.restore.kind === 'none' || info.restore.kind === 'required';
  return (
    <div data-testid="rollback-fallback" className="flex flex-col gap-2 border-b border-border px-4 py-3 text-sm last:border-b-0">
      <p className="font-medium">{C.fallbackTitle(v)}</p>
      {reason ? <p className="text-xs text-muted-foreground">{reason}</p> : null}
      <ol className="list-decimal pl-5 text-xs text-muted-foreground">{C.fallbackSteps(v).map((s) => <li key={s}>{s}</li>)}</ol>
      <div className="flex flex-wrap gap-2">
        {info.target.dmgUrl ? <Button size="sm" variant="secondary" onClick={() => void preload().rollback.openDmg(v)}><Download aria-hidden />{C.dmgButton(v)}</Button> : null}
        {canRestore ? (
          <Button size="sm" variant="danger" solid onClick={() => void preload().rollback.restoreAndQuit(v)}>{info.restore.kind === 'required' ? C.fallbackRestore : C.fallbackNoRestore}</Button>
        ) : null}
      </div>
    </div>
  );
}
