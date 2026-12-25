import { plainText } from '../lib/plainError';
import { FolderOpen } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { DATA_PAGE, SETTINGS_NAV } from '#config';
import { DB_RECOVERY, type BackupInfo } from '@idx/protocol/config-db-safety';
import { preload } from '../host/preload';
import { backupAge, compactTime, formatAge, formatBytes } from '../lib/format';
import { useAsync } from '../lib/useAsync';
import { useClient } from '../store/context';
import { Button, Dialog, DialogFooter, Input, toast } from '../ui';
import { Section, SettingRow } from './row';

const C = DB_RECOVERY.settings;
const P = DATA_PAGE.copy;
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

/** One `db.status` for the Backups section and the Backup retention fold. */
export function useBackupStatus() {
  const client = useClient();
  return useAsync(() => client.call('db.status', {}), []);
}
export type BackupStatus = ReturnType<typeof useBackupStatus>;

/** Settings ▸ Data ▸ Backups. The copies are the section, the way Time Machine lists snapshots. Confirm names only the one you picked. */
export function BackupsSection({ status }: { status: BackupStatus }) {
  const client = useClient();
  const [busy, setBusy] = useState(false);
  const [picked, setPicked] = useState<string | null>(null);
  const [restoring, setRestoring] = useState(false);
  const cancel = useRef<HTMLButtonElement>(null);
  const pickedRef = useRef<string | null>(null);
  const restoreGen = useRef(0);
  const restoreBusy = useRef(false);
  pickedRef.current = picked;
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
  const dismissRestore = () => {
    restoreGen.current += 1;
    restoreBusy.current = false;
    pickedRef.current = null;
    setRestoring(false);
    setPicked(null);
  };
  const restore = async () => {
    if (!picked || restoreBusy.current) return;
    const name = picked;
    const mine = restoreGen.current;
    restoreBusy.current = true;
    setRestoring(true);
    try {
      let running = 0;
      try {
        const l = await client.call('session.list', {});
        running = l.filter((x) => x.status === 'working' && !x.archived).length;
      } catch (e) {
        if (mine !== restoreGen.current || pickedRef.current !== name) return;
        toast({ title: C.failed, description: e instanceof Error ? e.message : String(e), tone: 'error' });
        return;
      }
      // Cancel, or a confirm of a different copy, landed while the list was in flight.
      if (mine !== restoreGen.current || pickedRef.current !== name) return;
      if (running > 0) { toast({ title: C.failed, description: C.restoreStopFirst(running), tone: 'warning' }); return; }
      const r = await preload().restoreBackup(name).catch((e: unknown) => ({ ok: false as const, cancelled: undefined, message: e instanceof Error ? e.message : String(e) }));
      if (mine !== restoreGen.current) return;
      if (!r.ok && !r.cancelled) toast({ title: C.failed, description: r.message, tone: 'error' });
      if (pickedRef.current === name) { pickedRef.current = null; setPicked(null); }
    } finally {
      if (mine === restoreGen.current) { restoreBusy.current = false; setRestoring(false); }
    }
  };
  const when = (at: number): string => compactTime(at, Date.now());
  const facts = (b: BackupInfo): string => [formatBytes(b.bytes), C.reason[b.reason]].filter(Boolean).join(' · ');
  const menu = s ? [{ kind: 'item' as const, id: 'open-backups', label: C.openFolder, icon: FolderOpen, onSelect: () => void preload().revealInFinder(s.dir) }] : [];
  const more = [P.chatsStay, s?.maintenance ? C.maintenanceLine(formatAge(Date.now() - s.maintenance.at), s.maintenance.messages, s.maintenance.permissions, s.maintenance.compact) : '', s && s.asides > 0 ? C.asideLine(s.asides) : ''].filter(Boolean).join(' ');
  return (
    <Section name={P.sections.backups} menu={menu} more={more}>
      <SettingRow k="action:backupNow" label={C.backupNow} help={s ? (newest ? C.last(backupAge(Date.now() - newest.createdAt), formatBytes(newest.bytes)) : C.none) : undefined} more={C.cardIntro}>
        <Button size="sm" variant="secondary" loading={busy} disabled={busy || !s} data-testid="backup-now" onClick={() => void backupNow()}>{C.backupNow}</Button>
      </SettingRow>
      {s?.dailyFailed ? <p data-testid="backup-daily-failed" role="status" className="type-caption text-muted-foreground">{C.dailyFailed(formatAge(Date.now() - s.dailyFailed.at), plainText(s.dailyFailed.message))}</p> : null}
      {s && s.totalBytes !== undefined && all.length > 0 ? (
        <SettingRow label={C.folderLabel} help={C.total(all.length, formatBytes(s.totalBytes))}>
          <Button size="sm" variant="secondary" data-testid="backups-total" onClick={() => void preload().revealInFinder(s.dir)}>{C.openFolder}</Button>
        </SettingRow>
      ) : null}
      {s && all.length === 0 ? <SettingRow label={C.none} help={C.emptyCopies} /> : null}
      {all.filter((b) => !blocked(b, s?.appSchema)).map((b) => (
        <SettingRow key={b.name} label={when(b.createdAt)} help={facts(b)}>
          <Button size="sm" variant="secondary" data-testid="backup-restore" onClick={() => setPicked(b.name)}>{C.restoreOne}</Button>
        </SettingRow>
      ))}
      {all.filter((b) => blocked(b, s?.appSchema)).map((b) => (
        <SettingRow key={b.name} label={when(b.createdAt)} help={facts(b)}>
          <span className="type-meta text-subtle-foreground">{blocked(b, s?.appSchema)}</span>
        </SettingRow>
      ))}
      <Dialog open={picked !== null} onOpenChange={(o) => { if (!o) dismissRestore(); }} title={C.restoreTitle} description={chosen ? C.restoreBody(when(chosen.createdAt)) : ''} initialFocusRef={cancel}>
        <DialogFooter>
          <Button ref={cancel} variant="primary" onClick={dismissRestore}>{C.restoreCancel}</Button>
          <Button variant="secondary" disabled={!picked || restoring} data-testid="backup-restore-confirm" onClick={() => void restore()}>{C.restoreButton}</Button>
        </DialogFooter>
      </Dialog>
    </Section>
  );
}

/** A number the host keeps (`db.setBackupKeep`), not a setting with a home: an input with its unit, the changed dot, and a reset that undoes. */
function RetentionRow({ label, help, more, unit, value, dflt, min, max, write }: { label: string; help: string; more: string; unit: string; value: number; dflt: number; min: number; max: number; write(n: number | null): Promise<unknown> }) {
  const [draft, setDraft] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const changed = value !== dflt;
  const commit = () => {
    if (draft === null) return;
    const t = draft.trim();
    if (t === '') { setError(null); setDraft(null); if (changed) void write(null); return; }
    const n = Number(t);
    if (!/^\d+$/.test(t) || n < min || n > max) { setError(`Enter a whole number from ${min} to ${max}.`); return; }
    setError(null); setDraft(null);
    if (n !== value) void write(n);
  };
  const reset = () => {
    const before = value;
    setDraft(null); setError(null);
    void write(null);
    toast({ title: SETTINGS_NAV.copy.resetDone(label), durationMs: SETTINGS_NAV.undoMs, action: { label: SETTINGS_NAV.copy.undo, onClick: () => void write(before) } });
  };
  return (
    <SettingRow label={label} help={help} more={more} error={error} changed={changed} defaultLabel={String(dflt)} onReset={reset}>
      <Input size="sm" inputMode="numeric" aria-label={label} aria-invalid={error ? true : undefined} value={draft ?? String(value)} placeholder={String(dflt)} className="w-24 text-right tabular-nums"
        onChange={(e) => setDraft(e.target.value)} onBlur={commit} onKeyDown={(e) => { if (e.key === 'Enter') commit(); else if (e.key === 'Escape' && draft !== null) { e.stopPropagation(); setDraft(null); setError(null); } }} />
      <span className="w-16 shrink-0 type-meta text-muted-foreground">{unit}</span>
    </SettingRow>
  );
}

/** Advanced ▸ Backup retention: how long a large tool result stays whole and how many daily copies are kept. */
export function BackupRetention({ status }: { status: BackupStatus }) {
  const client = useClient();
  const s = status.data;
  const base = useRef({ keep: 0, shorten: 0 });
  const desired = useRef({ keep: 0 as number | null, shorten: 0 as number | null });
  const busy = useRef(false);
  const primed = useRef(false);
  if (s && !primed.current) {
    primed.current = true;
    base.current = { keep: s.keep, shorten: s.shortenDays };
    desired.current = { keep: s.keep, shorten: s.shortenDays };
  }
  useEffect(() => {
    if (!s || busy.current) return;
    if (desired.current.keep !== base.current.keep || desired.current.shorten !== base.current.shorten) return;
    base.current = { keep: s.keep, shorten: s.shortenDays };
    desired.current = { keep: s.keep, shorten: s.shortenDays };
  }, [s]);
  const enqueue = () => {
    if (!s || busy.current) return;
    const d = desired.current;
    const b = base.current;
    const shortenChanged = d.shorten !== b.shorten;
    const keepChanged = d.keep !== b.keep;
    if (!keepChanged && !shortenChanged) return;
    const body: { keep: number | null; shortenDays?: number | null } = shortenChanged ? { keep: d.keep, shortenDays: d.shorten } : { keep: d.keep };
    busy.current = true;
    void client.call('db.setBackupKeep', body).then(
      (res) => {
        base.current = { keep: res.keep, shorten: res.shortenDays };
        if (desired.current.keep === null || desired.current.keep === body.keep) desired.current.keep = res.keep;
        if (body.shortenDays !== undefined && (desired.current.shorten === null || desired.current.shorten === body.shortenDays)) desired.current.shorten = res.shortenDays;
      },
      () => {
        desired.current = { keep: base.current.keep, shorten: base.current.shorten };
        toast({ title: C.failed, description: "The backup setting wasn't saved", tone: 'error' });
      },
    ).finally(() => {
      busy.current = false;
      status.retry();
      enqueue();
    });
  };
  if (!s) return null;
  return (
    <Section name={P.sections.retention}>
      <RetentionRow label={C.shortenLabel} help={P.shortenHelp} more={C.shortenHint} unit={C.shortenUnit} value={s.shortenDays} dflt={s.shortenDefault} min={s.shortenMin} max={s.shortenMax} write={(n) => { desired.current.shorten = n; enqueue(); return Promise.resolve(); }} />
      <RetentionRow label={C.keepLabel} help={P.keepHelp} more={`${C.keepHint}`} unit={P.keepUnit} value={s.keep} dflt={s.keepDefault} min={s.keepMin} max={s.keepMax} write={(n) => { desired.current.keep = n; enqueue(); return Promise.resolve(); }} />
    </Section>
  );
}
