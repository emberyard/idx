import { FolderOpen } from 'lucide-react';
import { useRef, useState, type ReactNode } from 'react';
import { DB_RECOVERY, type BackupInfo } from '@idx/protocol/config-db-safety';
import { preload } from '../host/preload';
import { formatAge, formatBytes } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, IconButton, Input, toast } from '../ui';
import { Card, Row } from './parts';

const C = DB_RECOVERY.settings;
const openable = (schema: number | null, appSchema: number | undefined, usable: boolean): boolean => usable && (appSchema == null || schema == null || schema <= appSchema);

/** Copies you can restore sit above the safety copies taken of the file you already have. */
function rank(b: BackupInfo, appSchema: number | undefined): number {
  if (!openable(b.schema, appSchema, b.usable)) return 2;
  if (b.reason === 'before-restore') return 1;
  return 0;
}

function blocked(b: BackupInfo, appSchema: number | undefined): string | null {
  if (!b.usable) return DB_RECOVERY.screen.unusableBackup;
  if (appSchema != null && b.schema != null && b.schema > appSchema) return DB_RECOVERY.screen.newerBackup;
  return null;
}

/** Closed by default. The fields mount only while open, so they cannot paint over the folder row. */
function BackupKeep({ openLabel, children }: { openLabel: string; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="border-b border-border">
      <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="flex min-h-row-slim w-full items-center px-4 py-3 text-left text-sm text-foreground">
        {openLabel}
      </button>
      {open ? children : null}
    </div>
  );
}

/** Settings ▸ Data ▸ Backups. The copies are the screen, the way Time Machine lists snapshots. Confirm names only the one you picked. */
export function BackupsCard() {
  const client = useClient();
  const status = useAsync(() => client.call('db.status', {}), []);
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const cancel = useRef<HTMLButtonElement>(null);
  const s = status.data;
  const all = [...(s?.backups ?? [])].sort((a, b) => rank(a, s?.appSchema) - rank(b, s?.appSchema) || b.createdAt - a.createdAt);
  const history = all.filter((b) => openable(b.schema, s?.appSchema, b.usable) && b.reason !== 'before-restore');
  const newest = history[0];
  const chosen = all.find((b) => b.name === picked);

  const backupNow = async () => {
    setBusy(true);
    try { await client.call('db.backupNow', {}); toast({ title: C.done, tone: 'success' }); }
    catch (e) { toast({ title: C.failed, description: e instanceof Error ? e.message : String(e), tone: 'error' }); }
    setBusy(false);
    status.retry();
  };
  const setKeep = (keep: number | null) => { void client.call('db.setBackupKeep', { keep }).then(status.retry, () => status.retry()); };
  const setDays = (shortenDays: number | null) => { if (!s) return; void client.call('db.setBackupKeep', { keep: s.keep, shortenDays }).then(status.retry, () => status.retry()); };
  const restore = async () => {
    if (!picked) return;
    const running = await client.call('session.list', {}).then((l) => l.filter((x) => x.status === 'working' && !x.archived).length, () => 0);
    if (running > 0) { toast({ title: C.failed, description: C.restoreStopFirst(running), tone: 'warning' }); return; }
    const r = await preload().restoreBackup(picked).catch((e: unknown) => ({ ok: false as const, cancelled: undefined, message: e instanceof Error ? e.message : String(e) }));
    if (!r.ok && !r.cancelled) toast({ title: C.failed, description: r.message, tone: 'error' });
    setPicked(null);
  };
  const reasonOf = (r: keyof typeof C.reason) => C.reason[r];
  const facts = (b: BackupInfo): string => [formatBytes(b.bytes), b.schema != null ? C.schemaOf(b.schema) : '', reasonOf(b.reason)].filter(Boolean).join(' · ');

  return (
    <Card>
      <Row label={C.cardTitle} description={s ? (newest ? C.last(formatAge(Date.now() - newest.createdAt), formatBytes(newest.bytes)) : C.none) : C.cardIntro}>
        <Button size="sm" variant="outline" disabled={busy || !s} data-testid="backup-now" onClick={() => void backupNow()}>{busy ? C.backingUp : C.backupNow}</Button>
      </Row>
      <Row label={C.messagesLabel} description={C.chatsStay} compact><span /></Row>
      {s?.maintenance ? (
        <Row label={C.maintenanceLabel} description={C.maintenanceLine(formatAge(Date.now() - s.maintenance.at), s.maintenance.messages, s.maintenance.permissions, s.maintenance.compact)} compact><span /></Row>
      ) : null}
      {s && all.length === 0 ? <Row label={C.none} description={C.emptyCopies} compact><span /></Row> : null}
      {all.filter((b) => !blocked(b, s?.appSchema)).map((b) => (
        <Row key={b.name} label={new Date(b.createdAt).toLocaleString()} description={facts(b)} compact>
          <Button size="xs" variant="outline" data-testid="backup-restore" onClick={() => setPicked(b.name)}>{C.restoreOne}</Button>
        </Row>
      ))}
      {all.some((b) => blocked(b, s?.appSchema)) ? <p className="px-4 pt-3 text-2xs text-muted-foreground">{DB_RECOVERY.screen.leaveThese}</p> : null}
      {all.filter((b) => blocked(b, s?.appSchema)).map((b) => {
        const why = blocked(b, s?.appSchema);
        return (
          <Row key={b.name} label={new Date(b.createdAt).toLocaleString()} description={facts(b)} compact>
            <span className="text-2xs text-subtle-foreground">{why}</span>
          </Row>
        );
      })}
      {s ? (
        // A flex (or any display) on a child of <details> beats the browser rule that hides a closed disclosure, so the
        // fields painted on top of the next row. Render them only while open.
        <BackupKeep openLabel={C.keepLabel}>
          <Row label={C.shortenLabel} description={C.shortenHint} compact>
            <div className="flex items-center gap-2">
              <Input type="number" aria-label={C.shortenLabel} className="w-20" min={s.shortenMin} max={s.shortenMax} value={s.shortenDays}
                onChange={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= s.shortenMin && n <= s.shortenMax) setDays(n); }} />
              <span className="text-2xs text-muted-foreground">{C.shortenUnit}</span>
              <Button size="xs" variant="ghost-muted" aria-label="Reset shorten days" disabled={s.shortenDays === s.shortenDefault} onClick={() => setDays(null)}>{C.reset}</Button>
            </div>
          </Row>
          <Row label={C.keepLabel} description={C.keepHint} compact>
            <div className="flex items-center gap-2">
              <Input type="number" aria-label={C.keepLabel} className="w-20" min={s.keepMin} max={s.keepMax} value={s.keep}
                onChange={(e) => { const n = Number(e.target.value); if (Number.isInteger(n) && n >= s.keepMin && n <= s.keepMax) setKeep(n); }} />
              <Button size="xs" variant="ghost-muted" disabled={s.keep === s.keepDefault} onClick={() => setKeep(null)}>{C.reset}</Button>
            </div>
          </Row>
        </BackupKeep>
      ) : null}
      {s ? (
        <Row label={C.folderLabel} description={s.asides > 0 ? `${C.onThisMac}. ${C.asideLine(s.asides)}` : C.onThisMac} compact>
          <IconButton label={C.openFolder} title={s.dir} size="sm" onClick={() => void preload().revealInFinder(s.dir)}><FolderOpen /></IconButton>
        </Row>
      ) : null}
      <Dialog open={picked !== null} onOpenChange={(o) => { if (!o) setPicked(null); }} title={C.restoreTitle} description={chosen ? C.restoreBody(new Date(chosen.createdAt).toLocaleString()) : ''} initialFocusRef={cancel}>
        <div className="flex justify-end gap-2 p-4">
          <Button ref={cancel} variant="primary" onClick={() => setPicked(null)}>{C.restoreCancel}</Button>
          <Button variant="outline" disabled={!picked} data-testid="backup-restore-confirm" onClick={() => void restore()}>{C.restoreButton}</Button>
        </div>
      </Dialog>
    </Card>
  );
}
