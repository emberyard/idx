import { useEffect, useState, type KeyboardEvent } from 'react';
import { DB_RECOVERY, type BackupInfo, type RecoveryAction, type RecoveryReport } from '@idx/protocol/config-db-safety';
import { copyText } from '../lib/clipboard';
import { formatBytes } from '../lib/format';
import { preload } from '../host/preload';
import { Button } from '../ui';
import { StartFailureView } from './StartFailureView';

const C = DB_RECOVERY;

/** Backups this build can open: readable, and not from a newer schema. */
export const restorable = (r: RecoveryReport): BackupInfo[] => r.backups.filter((b) => b.usable && (b.schema === null || b.schema <= r.appSchema));

/**
 * ticket 549: the exits for a report, in the fixed screen order. Retry is offered only where it can change the outcome
 * (the file is in use, cannot be read, or a backup copy failed); on a damaged file it would repeat the same failure.
 */
export function exitsFor(r: RecoveryReport): RecoveryAction[] {
  const some = restorable(r);
  const restore: RecoveryAction[] = some.length > 0 ? (some.length > 1 ? ['restoreLatest', 'chooseBackup'] : ['restoreLatest']) : [];
  const tail: RecoveryAction[] = ['openFolder', 'copy', 'quit'];
  switch (r.kind) {
    case 'empty': case 'missing': case 'not-sqlite': case 'corrupt': return [...restore, 'startFresh', ...tail];
    case 'newer': return [...restore, ...tail];
    case 'shrunk': return ['openAnyway', ...restore, ...tail];
    case 'locked': case 'unreadable': case 'host-silent': return ['retry', ...tail];
    case 'backup-failed': return ['retry', 'openAnyway', ...tail];
    case 'restore-failed': return ['openAnyway', ...(some.length > 1 ? ['chooseBackup' as const] : []), ...tail];
  }
}

const when = (ms: number): string => new Date(ms).toLocaleString();

export const detailsText = (r: RecoveryReport): string => r.kind === 'host-silent' ? [C.kinds[r.kind].title, C.kinds[r.kind].reason, `Reported: ${r.detail}`, `Data folder: ${r.dataDir}`].join('\n') : [
  C.kinds[r.kind].title, C.kinds[r.kind].reason, `Check: ${r.detail}`, `File: ${r.file} (${r.bytes} bytes, schema ${r.schema ?? 'unknown'}, this build knows ${r.appSchema})`,
  `Backups: ${r.backups.length === 0 ? 'none' : r.backups.map((b) => `${b.name} (${b.bytes} bytes, ${b.schema == null ? 'version unknown' : C.settings.schemaOf(b.schema)}${b.usable ? '' : ', not readable'})`).join('; ')}`,
].join('\n');

/** The Recovery screen: the host refused idx.db and says why in plain words, with every way out. Nothing it does deletes data. */
export function RecoveryScreen({ report }: { report: RecoveryReport }) {
  const info = C.kinds[report.kind];
  const exits = exitsFor(report);
  const some = restorable(report);
  const [step, setStep] = useState<'main' | 'choose' | 'confirmFresh'>('main');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { setStep('main'); setMessage(null); setBusy(false); }, [report.at]);

  const run = async (action: 'restoreLatest' | 'restoreBackup' | 'startFresh' | 'openAnyway' | 'retry' | 'openFolder' | 'quit', name?: string): Promise<void> => {
    setBusy(true);
    setMessage(null);
    const r = await preload().recovery.run(action, name).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
    setBusy(false);
    if (!r.ok) setMessage(C.screen.failed(r.message));
  };
  const label = (a: RecoveryAction): string => (a === 'openAnyway' ? (report.kind === 'backup-failed' ? C.openAnywayBackup : report.kind === 'restore-failed' ? C.openAnywayRestore : C.exits.openAnyway.label) : C.exits[a].label);
  const onExit = (a: RecoveryAction): void => {
    if (a === 'restoreLatest') void run('restoreLatest');
    else if (a === 'chooseBackup') setStep('choose');
    else if (a === 'startFresh') setStep('confirmFresh');
    else if (a === 'copy') void copyText(detailsText(report), 'Details');
    else void run(a);
  };
  const onKeyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || e.metaKey || e.ctrlKey || e.altKey || busy) return;
    const t = e.target as HTMLElement;
    if (e.key === 'Escape' && step !== 'main') { e.preventDefault(); setStep('main'); return; }
    if (e.key === 'Enter' && step === 'main' && (t === e.currentTarget || t.tagName === 'DIV')) { e.preventDefault(); onExit(exits[0]!); }
  };
  const newest = some[0];

  const first = exits[0]!;
  const rest = exits.slice(1).filter((a) => a !== 'copy');
  const sub = step === 'choose' ? (
    <div data-testid="recovery-choose" className="flex w-full flex-col gap-2 text-xs">
      <p className="font-medium text-foreground">{C.screen.pickerTitle}</p>
      <p>{C.screen.pickerHint}</p>
      <ul className="flex flex-col gap-1">
        {report.backups.map((b) => (
          <li key={b.name} className="flex items-center justify-between gap-2 text-left">
            <span className="min-w-0 truncate">{when(b.createdAt)} · {formatBytes(b.bytes)}{b.schema != null ? ` · ${C.settings.schemaOf(b.schema)}` : ''}{C.settings.reason[b.reason] ? ` · ${C.settings.reason[b.reason]}` : ''}</span>
            {b.usable && (b.schema === null || b.schema <= report.appSchema)
              ? <Button size="xs" variant="outline" disabled={busy} data-testid="recovery-pick" onClick={() => void run('restoreBackup', b.name)}>{C.screen.pickerRestore}</Button>
              : <span className="text-2xs text-subtle-foreground">{b.usable ? C.screen.newerBackup : C.screen.unusableBackup}</span>}
          </li>
        ))}
      </ul>
      <div><Button size="sm" variant="ghost" onClick={() => setStep('main')}>{C.screen.pickerCancel}</Button></div>
    </div>
  ) : step === 'confirmFresh' ? (
    <div data-testid="recovery-confirm" className="flex w-full flex-col items-center gap-2 text-xs">
      <p>{C.screen.startFreshConfirm}</p>
      <div className="flex gap-2">
        <Button size="sm" variant="primary" disabled={busy} data-testid="recovery-fresh" onClick={() => void run('startFresh')}>{C.screen.startFreshButton}</Button>
        <Button size="sm" variant="ghost" onClick={() => setStep('main')}>{C.screen.pickerCancel}</Button>
      </div>
    </div>
  ) : null;

  // ticket 531's shared failure layout: reason, exits in the fixed order (Retry first), Copy details, Details fold.
  return (
    <div data-testid="recovery" data-kind={report.kind} onKeyDown={onKeyDown} className="flex h-full flex-col bg-background">
      <div className="app-drag h-topbar shrink-0 border-b border-border" />
      <div className="flex flex-1 flex-col items-center justify-center">
        <StartFailureView
          idPrefix="recovery"
          copy={info}
          hideKeys
          message={detailsText(report)}
          details={detailsText(report)}
          retry={{ label: busy ? C.screen.busy : label(first), onClick: () => (step === 'main' ? onExit(first) : undefined), busy: busy || step !== 'main' }}
          moreExits={step === 'main' ? rest.map((a) => (
            <Button key={a} size="sm" variant={a === 'quit' ? 'ghost' : 'outline'} data-exit={a} disabled={busy} title={C.exits[a].hint || undefined} onClick={() => onExit(a)}>{label(a)}</Button>
          )) : null}
          fixBody={sub}
          extra={(
            <>
              <p data-testid="recovery-promise" className="text-xs text-muted-foreground">{C.screen.kept}</p>
              {report.kind === 'host-silent' ? null : <p data-testid="recovery-backup" className="text-xs text-muted-foreground">{newest ? `${C.screen.latest(when(newest.createdAt), formatBytes(newest.bytes))}${newest.schema != null ? ` · ${C.settings.schemaOf(newest.schema)}` : ''}` : C.screen.noBackups}</p>}
              {message ? <p data-testid="recovery-error" role="status" className="text-xs text-error-foreground">{message}</p> : null}
              <p className="text-2xs text-muted-foreground">{C.screen.foldersLine(report.dataDir)}</p>
            </>
          )}
        />
      </div>
    </div>
  );
}
