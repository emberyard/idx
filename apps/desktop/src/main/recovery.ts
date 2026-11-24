import { UNITS } from '@idx/protocol/config';
import { DB_SAFETY, type RecoveryReport } from '@idx/protocol/config-db-safety';
import { clearProblem, listBackups, readProblem, restoreBackup, startFresh, writeAck, writeRestoreRequest } from '@idx/host/db-recovery';
import type { RecoveryResult, RecoveryRun } from '../shared/bridge';
import type { Log } from './log';

export interface RecoveryDeps {
  dataDir: string;
  now(): number;
  log: Log;
  /** Starts the host again (the supervisor's retryNow). */
  retryHost(): void;
  openFolder(path: string): void;
  quit(): void;
  /** Tells every window the report changed (null = over). */
  broadcast(report: RecoveryReport | null): void;
}

/**
 * IDX-549: the state behind the Recovery screen. Holds the report the host refused with, performs the exits (file moves only,
 * never a delete; no SQLite in this process), and starts the host again when the person has acted. The exits that cannot help
 * (Retry on a damaged file) are simply not offered by the screen; this class does not second-guess the screen's list, except
 * that Restore latest never picks a backup it already tried this run, so a bad backup cannot loop.
 */
export class RecoveryController {
  private report: RecoveryReport | null = null;
  private readonly tried = new Set<string>();
  private waiters: Array<(d: 'retry' | 'quit') => void> = [];

  constructor(private readonly d: RecoveryDeps) {}

  get current(): RecoveryReport | null { return this.report; }

  /** The host exited asking for the person: read its report and show it. */
  showFromFile(): RecoveryReport {
    const r = readProblem(this.d.dataDir) ?? this.fallback();
    this.show(r);
    return r;
  }

  show(report: RecoveryReport): void {
    this.report = { ...report, backups: listBackups(this.d.dataDir) }; // the folder is the truth, not the host's older listing
    this.d.broadcast(this.report);
  }

  /** Resolves at the person's next decision: 'retry' (the host is being started again) or 'quit'. */
  decision(): Promise<'retry' | 'quit'> {
    return new Promise((resolve) => { this.waiters.push(resolve); });
  }

  async run(action: RecoveryRun, name?: string): Promise<RecoveryResult> {
    const report = this.report;
    const now = this.d.now();
    try {
      switch (action) {
        case 'openFolder': this.d.openFolder(this.d.dataDir); return { ok: true };
        case 'quit': this.settle('quit'); this.d.quit(); return { ok: true };
        case 'retry': this.finish(); return { ok: true };
        case 'openAnyway': if (report) writeAck(this.d.dataDir, report.kind, now); this.finish(); return { ok: true };
        case 'startFresh': { const r = startFresh(this.d.dataDir, now); this.d.log('info', `recovery: started fresh; previous file kept at ${r.aside ?? '(none)'}`); this.finish(); return { ok: true, keptAt: r.aside }; }
        case 'restoreLatest':
        case 'restoreBackup': {
          const pick = action === 'restoreBackup' ? name : this.latestUsable(report)?.name;
          if (!pick) return { ok: false, message: 'There is no backup to restore.' };
          const cap = report?.appSchema;
          const r = restoreBackup(this.d.dataDir, pick, now, cap && cap > 0 ? cap : undefined);
          this.tried.add(pick); // only a restore that landed: a throw (disk full) must leave this backup available
          this.d.log('info', `recovery: restored ${pick}; previous file kept at ${r.aside ?? '(none)'}`);
          this.finish();
          return { ok: true, keptAt: r.aside };
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      this.d.log('error', `recovery ${action} failed: ${message}`);
      return { ok: false, message };
    }
  }

  /** Settings > Restore…: the request is applied by the host's next start (before it opens idx.db). */
  requestRestore(name: string): { ok: true } | { ok: false; message: string } {
    const b = listBackups(this.d.dataDir).find((x) => x.name === name);
    if (!b) return { ok: false, message: 'That backup is no longer in the backups folder.' };
    if (!b.usable) return { ok: false, message: 'That backup is not a readable database.' };
    const cap = this.report?.appSchema;
    if (cap !== undefined && cap > 0 && b.schema !== null && b.schema > cap) return { ok: false, message: 'That backup is from a newer version of this app.' };
    writeRestoreRequest(this.d.dataDir, name, this.d.now());
    return { ok: true };
  }

  private latestUsable(report: RecoveryReport | null): { name: string } | undefined {
    const appSchema = report?.appSchema ?? Number.POSITIVE_INFINITY;
    return listBackups(this.d.dataDir).find((b) => b.usable && b.reason !== 'before-restore' && !this.tried.has(b.name) && (b.schema === null || b.schema <= appSchema));
  }

  /**
   * IDX-550: the host did not say it was ready in time. The same screen shows the host's last output and Retry (the startup
   * loop restarts the host itself when this resolves 'retry', so the controller does not).
   */
  askHostSilent(lastOutput: readonly string[], waitedMs: number): Promise<'retry' | 'quit'> {
    this.hostSilent = true;
    const detail = `The service gave no ready signal within ${Math.round(waitedMs / UNITS.secondMs)} seconds.${lastOutput.length > 0 ? ` Last output: ${lastOutput.join(' | ')}` : ' It produced no output; see logs/host.log in the data folder.'}`;
    this.show({ kind: 'host-silent', detail, dataDir: this.d.dataDir, file: `${this.d.dataDir}/idx.db`, bytes: 0, schema: null, appSchema: 0, at: this.d.now(), appVersion: null, backups: [] });
    return this.decision();
  }

  private hostSilent = false;

  /** IDX-550: the host came up by itself while the silent-host screen was showing: close it. */
  dismissHostSilent(): void {
    if (!this.hostSilent) return;
    this.hostSilent = false;
    this.report = null;
    this.d.broadcast(null);
    this.settle('retry');
  }

  private finish(): void {
    const silent = this.hostSilent;
    this.hostSilent = false;
    if (!silent) clearProblem(this.d.dataDir);
    this.report = null;
    this.d.broadcast(null);
    this.settle('retry');
    if (!silent) this.d.retryHost();
  }

  private settle(d: 'retry' | 'quit'): void {
    const w = this.waiters;
    this.waiters = [];
    for (const f of w) f(d);
  }

  private fallback(): RecoveryReport {
    return { kind: 'unreadable', detail: `The service stopped with code ${DB_SAFETY.exitCode} but left no report.`, dataDir: this.d.dataDir, file: `${this.d.dataDir}/idx.db`, bytes: 0, schema: null, appSchema: 0, at: this.d.now(), appVersion: null, backups: listBackups(this.d.dataDir) };
  }
}
