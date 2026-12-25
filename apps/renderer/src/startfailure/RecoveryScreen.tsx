import { plainText } from '../lib/plainError';
import { useEffect, useRef, useState, type KeyboardEvent } from 'react';
import { DB_RECOVERY, type BackupInfo, type RecoveryAction, type RecoveryReport } from '@idx/protocol/config-db-safety';
import { copyText } from '../lib/clipboard';
import { formatBytes, plainWhen } from '../lib/format';
import { preload } from '../host/preload';
import { Button, Card, Fold, Row, Tooltip } from '../ui';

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
    case 'synced-folder': return ['openAnyway', ...tail];
  }
}

const when = (ms: number): string => plainWhen(ms);

/** Copies this build can open come first. The rest stay listed, under Leave these. */
export function orderedBackups(r: RecoveryReport): BackupInfo[] {
  const open = (b: BackupInfo): boolean => b.usable && (b.schema === null || b.schema <= r.appSchema);
  return [...r.backups].sort((a, b) => Number(open(b)) - Number(open(a)) || b.createdAt - a.createdAt);
}

/** Ticket 1444: the steps that move a synced data folder back to this Mac. */
export const syncedSteps = (r: RecoveryReport): string[] => !r.synced ? [] : r.synced.linked ? C.synced.linkedSteps(r.dataDir, r.synced.realPath) : C.synced.plainSteps(r.synced.realPath);
const titleOf = (r: RecoveryReport): string => (r.kind === 'synced-folder' && r.synced ? C.synced.title(r.synced.service) : C.kinds[r.kind].title);

export const detailsText = (r: RecoveryReport): string => r.kind === 'synced-folder' ? [titleOf(r), C.kinds[r.kind].reason, `Check: ${r.detail}`, `${C.synced.stepsTitle}:`, ...syncedSteps(r).map((s, i) => `${i + 1}. ${s}`), `Data folder: ${r.dataDir}`].join('\n') : r.kind === 'host-silent' ? [C.kinds[r.kind].title, C.kinds[r.kind].reason, `Reported: ${r.detail}`, `Data folder: ${r.dataDir}`].join('\n') : [
  C.kinds[r.kind].title, C.kinds[r.kind].reason, `Check: ${r.detail}`, `File: ${r.file} (${r.bytes} bytes, schema ${r.schema ?? 'unknown'}, this build knows ${r.appSchema})`,
  `Backups: ${r.backups.length === 0 ? 'none' : r.backups.map((b) => `${b.name} (${b.bytes} bytes, ${b.schema == null ? 'version unknown' : C.settings.schemaOf(b.schema)}${b.usable ? '' : ', not readable'})`).join('; ')}`,
].join('\n');

function SelectedCopy({ report, picked, busy, onPick, onRestore }: {
  report: RecoveryReport;
  picked: string;
  busy: boolean;
  onPick: (name: string) => void;
  onRestore: (name: string) => void;
}) {
  const chosen = report.backups.find((b) => b.name === picked) ?? report.backups[0]!;
  const can = chosen.usable && (chosen.schema === null || chosen.schema <= report.appSchema);
  return (
    <Card padded={false} data-testid="recovery-choose" className="grid w-full max-w-3xl grid-cols-[auto_minmax(0,1fr)] overflow-hidden text-left">
      <ul className="w-sidebar overflow-auto border-r border-border">
        {report.backups.map((b, i) => {
          const openable = b.usable && (b.schema === null || b.schema <= report.appSchema);
          const prev = report.backups[i - 1];
          const prevOpen = prev ? prev.usable && (prev.schema === null || prev.schema <= report.appSchema) : true;
          const on = b.name === chosen.name;
          return (
            <li key={b.name}>
              {!openable && prevOpen ? <p className="px-3 pt-3 text-2xs text-muted-foreground">{C.screen.leaveThese}</p> : null}
              <Row variant="selectable" size="lg" selected={on} onClick={() => onPick(b.name)} title={when(b.createdAt)}
                description={`${formatBytes(b.bytes)}${b.schema != null ? ` · ${C.settings.schemaOf(b.schema)}` : ''}`}
                {...(!openable ? { meta: b.usable ? C.screen.newerBackup : C.screen.unusableBackup } : {})} />
            </li>
          );
        })}
      </ul>
      <div className="flex flex-col items-start gap-4 p-6">
        <div className="flex flex-col gap-2">
          <p className="text-sm font-medium text-foreground">{C.screen.selectedTitle}</p>
          <p className="type-stat text-foreground">{when(chosen.createdAt)}</p>
          <p className="text-sm text-muted-foreground">{formatBytes(chosen.bytes)}{chosen.schema != null ? ` · ${C.settings.schemaOf(chosen.schema)}` : ''}{C.settings.reason[chosen.reason] ? ` · ${C.settings.reason[chosen.reason]}` : ''}</p>
          <p className="max-w-prose text-sm text-muted-foreground">{can ? C.screen.selectedBody : (chosen.usable ? C.screen.newerBackup : C.screen.unusableBackup)}</p>
          {can ? <Button size="sm" variant="primary" className="self-start" disabled={busy} data-testid="recovery-pick" onClick={() => onRestore(chosen.name)}>{busy ? C.screen.busy : C.screen.pickerRestore}</Button> : null}
        </div>
      </div>
    </Card>
  );
}

/** The Recovery screen: the host refused idx.db and says why in plain words, with every way out. Nothing it does deletes data. */
export function RecoveryScreen({ report }: { report: RecoveryReport }) {
  const info = C.kinds[report.kind];
  const exits = exitsFor(report);
  const some = restorable(report);
  const [step, setStep] = useState<'main' | 'choose' | 'confirmFresh'>('main');
  const rootRef = useRef<HTMLDivElement>(null);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string | null>(null);
  const [picked, setPicked] = useState<string | null>(null);
  useEffect(() => { setStep('main'); setMessage(null); setBusy(false); setPicked(null); }, [report.at]);
  useEffect(() => { rootRef.current?.focus(); }, [report.at]);

  const run = async (action: 'restoreLatest' | 'restoreBackup' | 'startFresh' | 'openAnyway' | 'retry' | 'openFolder' | 'quit', name?: string): Promise<void> => {
    setBusy(true);
    setMessage(null);
    const r = await preload().recovery.run(action, name).catch((e: unknown) => ({ ok: false as const, message: e instanceof Error ? e.message : String(e) }));
    setBusy(false);
    if (!r.ok) setMessage(C.screen.failed(plainText(r.message)));
  };
  const label = (a: RecoveryAction): string => (a === 'openAnyway' ? (report.kind === 'backup-failed' ? C.openAnywayBackup : report.kind === 'restore-failed' ? C.openAnywayRestore : report.kind === 'synced-folder' ? C.synced.openAnyway : C.exits.openAnyway.label) : C.exits[a].label);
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
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      const names = orderedBackups(report).map((b) => b.name);
      if (names.length === 0) return;
      e.preventDefault();
      const i = Math.max(0, names.indexOf(picked ?? names[0]!));
      const next = names[(i + (e.key === 'ArrowDown' ? 1 : names.length - 1)) % names.length]!;
      setPicked(next);
      return;
    }
    if (e.key === 'Enter' && step === 'main' && (t === e.currentTarget || t.tagName === 'DIV')) {
      e.preventDefault();
      const name = restoreName();
      if (name) void run('restoreBackup', name);
      // A synced-folder warning is never passed by a stray Enter: Open it anyway takes a click.
      else if (!(showList && first === 'restoreLatest') && report.kind !== 'synced-folder') onExit(exits[0]!);
    }
  };
  const newest = some[0];
  const first = exits[0]!;
  const rest = exits.slice(1).filter((a) => a !== 'copy' && a !== 'chooseBackup');
  const quietBackups = report.kind === 'host-silent' || report.kind === 'synced-folder';
  const showList = !quietBackups && report.backups.length > 0;
  const openableName = (name: string | null): boolean => some.some((b) => b.name === name);
  const restoreName = (): string | undefined => {
    if (!showList || first !== 'restoreLatest') return undefined;
    if (picked) return openableName(picked) ? picked : undefined;
    return some[0]?.name;
  };

  return (
    <div ref={rootRef} tabIndex={-1} data-testid="recovery" data-kind={report.kind} onKeyDown={onKeyDown} className="flex h-full min-h-0 flex-col bg-background outline-none">
      <div className="app-drag traffic-row shrink-0 border-b border-border" />
      <div className="grid min-h-0 flex-1 grid-cols-[auto_minmax(0,1fr)]">
        <aside className="flex w-sidebar flex-col gap-4 border-r border-border bg-card px-8 py-10">
          <p data-testid="recovery-title" className="section-title">{titleOf(report)}</p>
          <p data-testid="recovery-reason" className="text-sm text-muted-foreground">{info.reason}</p>
          {report.kind === 'synced-folder' ? null : <p data-testid="recovery-promise" className="text-sm text-foreground">{C.screen.kept}</p>}
          <p data-testid="recovery-folder" className="mt-auto text-2xs text-muted-foreground [overflow-wrap:anywhere]">{C.screen.foldersLine(report.dataDir)}</p>
        </aside>
        <div className="flex min-h-0 flex-1 items-center overflow-auto px-8 py-10">
        <div data-testid="recovery-start" data-start-failure data-kind={report.kind} className="flex w-full flex-col items-start gap-4 text-left">
          {quietBackups || showList ? null : (
            <p data-testid="recovery-backup" className="text-xs text-muted-foreground">
              {newest ? `${C.screen.latest(when(newest.createdAt), formatBytes(newest.bytes))}${newest.schema != null ? ` · ${C.settings.schemaOf(newest.schema)}` : ''}` : C.screen.noBackups}
            </p>
          )}
          {report.kind === 'synced-folder' && report.synced ? (
            <Card size="sm" data-testid="recovery-synced" className="flex w-full max-w-prose flex-col items-start gap-2">
              <p className="text-sm font-medium text-foreground">{C.synced.stepsTitle}</p>
              <ol className="list-decimal space-y-1 pl-5 text-sm text-muted-foreground [overflow-wrap:anywhere]">
                {syncedSteps(report).map((s) => <li key={s}>{s}</li>)}
              </ol>
              <p className="text-xs text-muted-foreground">{C.synced.each}</p>
            </Card>
          ) : null}
          {message ? <p data-testid="recovery-error" role="status" className="text-xs text-error-foreground">{message}</p> : null}
          {step === 'confirmFresh' ? (
            <Card size="sm" data-testid="recovery-confirm" className="flex w-full flex-col items-start gap-2 type-meta">
              <p>{C.screen.startFreshConfirm}</p>
              <div className="flex gap-2">
                <Button size="sm" variant="primary" onClick={() => setStep('main')}>{C.screen.pickerCancel}</Button>
                <Button size="sm" variant="secondary" disabled={busy} data-testid="recovery-fresh" onClick={() => void run('startFresh')}>{C.screen.startFreshButton}</Button>
              </div>
            </Card>
          ) : (
            <div className="flex flex-wrap items-center gap-2">
              {showList && first === 'restoreLatest' ? null : (
                <Button size="sm" variant="primary" disabled={busy} onClick={() => onExit(first)}>{busy ? C.screen.busy : label(first)}</Button>
              )}
              {rest.map((a) => (
                C.exits[a].hint
                  ? <Tooltip key={a} label={C.exits[a].hint}><Button size="sm" variant="secondary" data-exit={a} disabled={busy} onClick={() => onExit(a)}>{label(a)}</Button></Tooltip>
                  : <Button key={a} size="sm" variant="secondary" data-exit={a} disabled={busy} onClick={() => onExit(a)}>{label(a)}</Button>
              ))}
              {exits.includes('chooseBackup') && !showList ? (
                <Button size="sm" variant="secondary" data-exit="chooseBackup" disabled={busy} onClick={() => onExit('chooseBackup')}>{label('chooseBackup')}</Button>
              ) : null}
              <Button size="sm" variant="quiet" onClick={() => onExit('copy')}>{C.exits.copy.label}</Button>
            </div>
          )}
          <Fold retain label={C.screen.detailsLabel} className="max-w-full text-xs text-muted-foreground" headerClassName="cursor-pointer select-none">
            <p data-testid="recovery-message" className="mt-1 select-text whitespace-pre-wrap text-left [overflow-wrap:anywhere]">{detailsText(report)}</p>
          </Fold>
          {showList ? (
            <SelectedCopy report={{ ...report, backups: orderedBackups(report) }} picked={picked ?? some[0]?.name ?? report.backups[0]!.name} busy={busy} onPick={setPicked} onRestore={(name) => void run('restoreBackup', name)} />
          ) : null}
        </div>
        </div>
      </div>
    </div>
  );
}
