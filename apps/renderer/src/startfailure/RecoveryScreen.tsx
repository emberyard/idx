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
  const rootRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => { setStep('main'); setMessage(null); setBusy(false); }, [report.at]);
  useEffect(() => { rootRef.current?.focus(); }, [report.at]);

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
  const rest = exits.slice(1).filter((a) => a !== 'copy' && a !== 'chooseBackup');
  const showList = report.kind !== 'host-silent' && report.backups.length > 0;

  return (
    <div ref={rootRef} tabIndex={-1} data-testid="recovery" data-kind={report.kind} onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col bg-background outline-none">
      <div className="app-drag h-topbar shrink-0 border-b border-border" />
      <div className="grid min-h-0 flex-1 grid-cols-1 content-start gap-6 overflow-auto px-8 py-6 lg:grid-cols-[minmax(18rem,24rem)_minmax(0,1fr)] lg:content-stretch">
        <div data-testid="recovery-start" data-start-failure data-kind={report.kind} className="flex flex-col items-start gap-3 text-left">
          <p data-testid="recovery-title" className="text-lg font-medium text-foreground">{info.title}</p>
          <p data-testid="recovery-reason" className="text-sm text-muted-foreground">{info.reason}</p>
          <p data-testid="recovery-promise" className="text-sm text-foreground">{C.screen.kept}</p>
          {report.kind === 'host-silent' ? null : (
            <p data-testid="recovery-backup" className="text-xs text-muted-foreground">
              {newest ? `${C.screen.latest(when(newest.createdAt), formatBytes(newest.bytes))}${newest.schema != null ? ` · ${C.settings.schemaOf(newest.schema)}` : ''}` : C.screen.noBackups}
            </p>
          )}
          {message ? <p data-testid="recovery-error" role="status" className="text-xs text-error-foreground">{message}</p> : null}
          <p className="text-2xs text-muted-foreground">{C.screen.foldersLine(report.dataDir)}</p>
          {step === 'confirmFresh' ? (
            <div data-testid="recovery-confirm" className="flex w-full flex-col items-start gap-2 rounded-xl border border-border bg-card p-3 text-xs">
              <p>{C.screen.startFreshConfirm}</p>
              <div className="flex gap-2">
                <Button size="sm" variant="primary" onClick={() => setStep('main')}>{C.screen.pickerCancel}</Button>
                <Button size="sm" variant="outline" disabled={busy} data-testid="recovery-fresh" onClick={() => void run('startFresh')}>{C.screen.startFreshButton}</Button>
              </div>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              <Button size="sm" variant="primary" disabled={busy} onClick={() => onExit(first)}>{busy ? C.screen.busy : label(first)}</Button>
              {rest.map((a) => (
                <Button key={a} size="sm" variant="outline" data-exit={a} disabled={busy} title={C.exits[a].hint || undefined} onClick={() => onExit(a)}>{label(a)}</Button>
              ))}
              {exits.includes('chooseBackup') && !showList ? (
                <Button size="sm" variant="outline" data-exit="chooseBackup" disabled={busy} onClick={() => onExit('chooseBackup')}>{label('chooseBackup')}</Button>
              ) : null}
              <Button size="sm" variant="ghost-muted" onClick={() => onExit('copy')}>{C.exits.copy.label}</Button>
            </div>
          )}
          <details className="max-w-full text-xs text-muted-foreground">
            <summary className="cursor-pointer select-none">{C.screen.detailsLabel}</summary>
            <p data-testid="recovery-message" className="mt-1 select-text whitespace-pre-wrap text-left [overflow-wrap:anywhere]">{detailsText(report)}</p>
          </details>
        </div>
        {showList ? (
          <div data-testid="recovery-choose" className="flex min-h-0 flex-col gap-2 overflow-auto rounded-xl border border-border bg-card p-4 text-left text-xs">
            <p className="text-sm font-medium text-foreground">{C.screen.pickerTitle}</p>
            <p className="text-muted-foreground">{C.screen.pickerHint}</p>
            <ul className="flex flex-col">
              {report.backups.map((b) => {
                const openable = b.usable && (b.schema === null || b.schema <= report.appSchema);
                return (
                  <li key={b.name} className="flex items-center justify-between gap-3 border-b border-border py-2 last:border-b-0">
                    <span className="min-w-0">{when(b.createdAt)} · {formatBytes(b.bytes)}{b.schema != null ? ` · ${C.settings.schemaOf(b.schema)}` : ''}{C.settings.reason[b.reason] ? ` · ${C.settings.reason[b.reason]}` : ''}</span>
                    {openable
                      ? <Button size="xs" variant="outline" disabled={busy} data-testid="recovery-pick" onClick={() => void run('restoreBackup', b.name)}>{C.screen.pickerRestore}</Button>
                      : <span className="shrink-0 text-2xs text-subtle-foreground">{b.usable ? C.screen.newerBackup : C.screen.unusableBackup}</span>}
                  </li>
                );
              })}
            </ul>
          </div>
        ) : <div className="hidden lg:block" />}
      </div>
    </div>
  );
}
