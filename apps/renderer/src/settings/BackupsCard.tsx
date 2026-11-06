import { FolderOpen } from 'lucide-react';
import { useRef, useState } from 'react';
import { DB_RECOVERY } from '@idx/protocol/config-db-safety';
import { preload } from '../host/preload';
import { formatAge, formatBytes } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, IconButton, Input, toast } from '../ui';
import { Card, Row } from './parts';

const C = DB_RECOVERY.settings;
const openable = (schema: number | null, appSchema: number | undefined, usable: boolean): boolean => usable && (appSchema == null || schema == null || schema <= appSchema);

/** ticket 549 Settings ▸ Data ▸ Backups: when the last copy was made, Back up now, Restore…, how many to keep (with Reset), and where they live. */
export function BackupsCard() {
  const client = useClient();
  const status = useAsync(() => client.call('db.status', {}), []);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const s = status.data;
  const all = s?.backups ?? [];
  const usable = all.filter((b) => openable(b.schema, s?.appSchema, b.usable));
  const history = usable.filter((b) => b.reason !== 'before-restore');
  const newest = (history[0] ?? usable[0]);

  const backupNow = async () => {
    setBusy(true);
    try { await client.call('db.backupNow', {}); toast({ title: C.done, tone: 'success' }); }
    catch (e) { toast({ title: C.failed, description: e instanceof Error ? e.message : String(e), tone: 'error' }); }
    setBusy(false);
    status.retry();
  };
  const setKeep = (keep: number | null) => { void client.call('db.setBackupKeep', { keep }).then(status.retry, () => status.retry()); };
  const restore = async () => {
    if (!picked) return;
    const running = await client.call('session.list', {}).then((l) => l.filter((x) => x.status === 'working' && !x.archived).length, () => 0);
    if (running > 0) { toast({ title: C.failed, description: C.restoreStopFirst(running), tone: 'warning' }); return; }
    const r = await preload().restoreBackup(picked).catch((e: unknown) => ({ ok: false as const, cancelled: undefined, message: e instanceof Error ? e.message : String(e) }));
    if (!r.ok && !r.cancelled) toast({ title: C.failed, description: r.message, tone: 'error' });
    setOpen(false);
  };
  const reasonOf = (r: keyof typeof C.reason) => C.reason[r];

  return (
    <Card>
      <Row label={C.cardTitle} description={s ? (newest ? C.last(formatAge(Date.now() - newest.createdAt), formatBytes(newest.bytes)) : C.none) : C.cardIntro}>
        <div className="flex items-center gap-2">
          <Button size="sm" variant="outline" disabled={busy || !s} data-testid="backup-now" onClick={() => void backupNow()}>{busy ? C.backingUp : C.backupNow}</Button>
          <Button size="sm" variant="outline" disabled={usable.length === 0} data-testid="backup-restore" onClick={() => { setPicked((history[0] ?? usable[0])?.name ?? null); setOpen(true); }}>{C.restore}</Button>
        </div>
      </Row>
      <Row label={C.messagesLabel} description={C.chatsStay} compact><span /></Row>
      {s?.maintenance ? (
        <Row label={C.maintenanceLabel} description={C.maintenanceLine(formatAge(Date.now() - s.maintenance.at), s.maintenance.messages, s.maintenance.permissions, s.maintenance.compact)} compact><span /></Row>
      ) : null}
      {s ? (
        <Row label={C.keepLabel} description={C.keepHint} compact>
          <div className="flex items-center gap-2">
            <Input type="number" aria-label={C.keepLabel} className="w-20" min={s.keepMin} max={s.keepMax} value={s.keep}
              onChange={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= s.keepMin && n <= s.keepMax) setKeep(n); }} />
            <Button size="xs" variant="ghost-muted" disabled={s.keep === s.keepDefault} onClick={() => setKeep(null)}>{C.reset}</Button>
          </div>
        </Row>
      ) : null}
      {s ? (
        <Row label={C.folderLabel} description={`${s.dir}${s.asides > 0 ? ` ${C.asideLine(s.asides)}` : ''}`} compact>
          <IconButton label={C.openFolder} size="sm" onClick={() => void preload().revealInFinder(s.dir)}><FolderOpen /></IconButton>
        </Row>
      ) : null}
      <Dialog open={open} onOpenChange={setOpen} title={C.restoreTitle} description={picked ? C.restoreBody(new Date(usable.find((b) => b.name === picked)?.createdAt ?? 0).toLocaleString()) : ''} initialFocusRef={cancel}>
        <div className="flex flex-col gap-3 p-4">
          <ul aria-label={C.restoreTitle} className="flex max-h-licence-text-max flex-col gap-1 overflow-y-auto">
            {all.map((b) => (
              <li key={b.name}>
                <label className={`flex items-center gap-2 text-xs ${b.usable ? '' : 'text-muted-foreground'}`}>
                  <input type="radio" name="backup" disabled={!openable(b.schema, s?.appSchema, b.usable)} checked={picked === b.name} onChange={() => setPicked(b.name)} />
                  <span>{new Date(b.createdAt).toLocaleString()} · {formatBytes(b.bytes)}{b.schema != null ? ` · ${C.schemaOf(b.schema)}` : ''}{reasonOf(b.reason) ? ` · ${reasonOf(b.reason)}` : ''}{b.usable ? '' : ` · ${C.unusableBackup}`}{b.usable && s?.appSchema != null && b.schema != null && b.schema > s.appSchema ? ` · ${DB_RECOVERY.screen.newerBackup}` : ''}</span>
                </label>
              </li>
            ))}
          </ul>
          <div className="flex justify-end gap-2">
            <Button ref={cancel} variant="outline" onClick={() => setOpen(false)}>{C.restoreCancel}</Button>
            <Button variant="primary" disabled={!picked} data-testid="backup-restore-confirm" onClick={() => void restore()}>{C.restoreButton}</Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}
