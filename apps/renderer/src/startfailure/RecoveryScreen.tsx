import { TriangleAlert } from 'lucide-react';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { DB_RECOVERY, type BackupInfo, type RecoveryAction, type RecoveryReport } from '@idx/protocol/config-db-safety';
import { copyText } from '../lib/clipboard';
import { formatBytes } from '../lib/format';
import { preload } from '../host/preload';
import { Button } from '../ui';

const C = DB_RECOVERY;

/** Backups this build can open: readable, and not from a newer schema. */
export const restorable = (r: RecoveryReport): BackupInfo[] => r.backups.filter((b) => b.usable && (b.schema === null || b.schema <= r.appSchema));

/**
 * IDX-549: the exits for a report, in the fixed screen order. Retry is offered only where it can change the outcome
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
    case 'locked': case 'unreadable': return ['retry', ...tail];
    case 'backup-failed': return ['retry', 'openAnyway', ...tail];
    case 'restore-failed': return ['openAnyway', ...(some.length > 1 ? ['chooseBackup' as const] : []), ...tail];
  }
}

const when = (ms: number): string => new Date(ms).toLocaleString();

export const detailsText = (r: RecoveryReport): string => [
  C.kinds[r.kind].title, C.kinds[r.kind].reason, `Check: ${r.detail}`, `File: ${r.file} (${r.bytes} bytes, schema ${r.schema ?? 'unknown'}, this build knows ${r.appSchema})`,
  `Backups: ${r.backups.length === 0 ? 'none' : r.backups.map((b) => `${b.name} (${b.bytes} bytes${b.usable ? '' : ', not readable'})`).join('; ')}`,
].join('\n');

/** The Recovery screen: the host refused idx.db and says why in plain words, with every way out. Nothing it does deletes data. */
export function RecoveryScreen({ report }: { report: RecoveryReport }) {
  const info = C.kinds[report.kind];
  const exits = exitsFor(report);
  const some = restorable(report);
  const [step, setStep] = useState<'main' | 'choose' | 'confirmFresh'>('main');
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const primaryRef = useRef<HTMLButtonElement>(null);
  useEffect(() => { setStep('main'); setMessage(null); setBusy(false); }, [report.at]);
  useEffect(() => { if (step === 'main' && (!document.activeElement || document.activeElement === document.body)) primaryRef.current?.focus(); }, [step, report.at]);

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

  return (
    <div data-testid="recovery" data-kind={report.kind} role="alert" tabIndex={-1} onKeyDown={onKeyDown} className="flex h-full flex-col bg-background">
      <div className="app-drag h-topbar shrink-0 border-b border-border" />
      <div className="mx-auto flex w-full max-w-prose flex-1 flex-col items-center justify-center gap-3 px-gutter py-6 text-center outline-none">
        <p className="flex items-center gap-2 text-sm font-medium text-foreground">
          <TriangleAlert aria-hidden className="size-icon shrink-0 text-warning-foreground" />
          <span data-testid="recovery-title">{info.title}</span>
        </p>
        <p data-testid="recovery-reason" className="text-xs text-muted-foreground">{info.reason}</p>
        <p data-testid="recovery-backup" className="text-xs text-muted-foreground">{newest ? C.screen.latest(when(newest.createdAt), formatBytes(newest.bytes)) : C.screen.noBackups}</p>
        {step === 'main' ? (
          <div data-testid="recovery-exits" className="flex flex-wrap items-center justify-center gap-2">
            {exits.map((a, i) => (
              <Button key={a} ref={i === 0 ? primaryRef : undefined} size="sm" variant={i === 0 ? 'primary' : a === 'copy' || a === 'quit' ? 'ghost' : 'outline'} data-exit={a} disabled={busy} title={C.exits[a].hint || undefined} onClick={() => onExit(a)}>
                {busy && i === 0 ? C.screen.busy : label(a)}
              </Button>
            ))}
          </div>
        ) : null}
        {step === 'choose' ? (
          <div data-testid="recovery-choose" className="flex w-full flex-col gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs">
            <p className="font-medium text-foreground">{C.screen.pickerTitle}</p>
            <p className="text-muted-foreground">{C.screen.pickerHint}</p>
            <ul className="flex flex-col gap-1">
              {report.backups.map((b) => (
                <li key={b.name} className="flex items-center justify-between gap-2 text-left">
                  <span className="min-w-0 truncate text-muted-foreground">{when(b.createdAt)} · {formatBytes(b.bytes)}{C.settings.reason[b.reason] ? ` · ${C.settings.reason[b.reason]}` : ''}</span>
                  {b.usable && (b.schema === null || b.schema <= report.appSchema)
                    ? <Button size="xs" variant="outline" disabled={busy} data-testid="recovery-pick" onClick={() => void run('restoreBackup', b.name)}>{C.screen.pickerRestore}</Button>
                    : <span className="text-2xs text-subtle-foreground">{C.screen.unusableBackup}</span>}
                </li>
              ))}
            </ul>
            <div><Button size="sm" variant="ghost" onClick={() => setStep('main')}>{C.screen.pickerCancel}</Button></div>
          </div>
        ) : null}
        {step === 'confirmFresh' ? (
          <div data-testid="recovery-confirm" className="flex w-full flex-col items-center gap-2 rounded-xl border border-border bg-card px-3 py-2.5 text-xs text-muted-foreground">
            <p>{C.screen.startFreshConfirm}</p>
            <div className="flex gap-2">
              <Button size="sm" variant="primary" disabled={busy} data-testid="recovery-fresh" onClick={() => void run('startFresh')}>{C.screen.startFreshButton}</Button>
              <Button size="sm" variant="ghost" onClick={() => setStep('main')}>{C.screen.pickerCancel}</Button>
            </div>
          </div>
        ) : null}
        {message ? <p data-testid="recovery-error" role="status" className="text-xs text-error-foreground">{message}</p> : null}
        <p className="text-2xs text-muted-foreground">{C.screen.foldersLine(report.dataDir)}</p>
        <details className="max-w-full text-2xs text-muted-foreground">
          <summary className="cursor-pointer select-none">{C.screen.detailsLabel}</summary>
          <p data-testid="recovery-details" className="mt-1 max-w-prose select-text whitespace-pre-wrap [overflow-wrap:anywhere]">{detailsText(report)}</p>
        </details>
      </div>
    </div>
  );
}
