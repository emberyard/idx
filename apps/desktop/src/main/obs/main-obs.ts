import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { basename, join, relative } from 'node:path';
import { DATA_PERMISSIONS, OBSERVABILITY } from '@idx/protocol/config';
import { ErrorStore, RotatingFile, createJsonLogger, folderUsageAsync, readTail, type JsonLog } from '@idx/protocol/log-file';
import { isLogName } from '@idx/protocol/log-view';
import type { LogRead } from '../../shared/bridge';
import { describeError, redact, scrubConfig, type ErrorRecord, type ErrorRecordInput } from '@idx/protocol/observability';

/** What the renderer shows as a calm "Something went wrong in X" notice (ids only, no content). */
export interface ObsNotice { id: string; component: string; where: string; message: string }

export interface MainDiagnostics {
  app: { name: string; version: string; flavor: string; packaged: boolean };
  runtime: { electron: string; chrome: string; node: string; v8: string };
  os: { platform: string; release: string; arch: string };
  dataDir: string;
  main: { pid: number; uptimeMs: number; rssBytes: number };
  host: { pid: number | null; restarts: number; lastDown: { ts: number; reason: string } | null };
  startupMs: number | null;
  /** `measuring`: the folder walk is still running in the background (the figures are the last finished ones, or empty); ask again shortly. */
  disk: { totalBytes: number; parts: Array<{ label: string; bytes: number }>; measuring?: boolean };
  crashDumps: number;
  logs: Array<{ name: string; bytes: number }>;
  errors: ErrorRecord[];
  /** Error occurrences since the start of the calendar day `weekDays - 1` days ago (matches the metrics week). */
  errorsThisWeek: number;
}

import { errorClassOf } from '@idx/protocol/config-incidents';
import { queueIncident } from './incident-queue.js';

export interface MainObsDeps {
  dataDir: string;
  home: string;
  version: string;
  app: MainDiagnostics['app'];
  runtime: MainDiagnostics['runtime'];
  os: MainDiagnostics['os'];
  now?: () => number;
  /** Process uptime in ms (Electron main). */
  uptimeMs: () => number;
  rssBytes: () => number;
  hostPid: () => number | undefined;
  /** Mirrors a log line to the console (dev runs). */
  echo?: (line: string, level: string) => void;
}

const E = OBSERVABILITY.errors;
/** Disk figures older than this are measured again (in the background) the next time Diagnostics asks. */
const DISK_MAX_AGE_MS = 60_000;

/**
 * IDX-67: the Electron main process's observability: `logs/main.jsonl`, the shared error records, crash dumps,
 * host restarts and the startup time. Electron-free (index.ts wires the real app/crashReporter events), so it is
 * unit-tested directly.
 */
export class MainObservability {
  readonly errors: ErrorStore;
  readonly logFile: RotatingFile;
  readonly crashDir: string;
  private readonly now: () => number;
  private readonly listeners = new Set<(n: ObsNotice) => void>();
  private restarts = 0;
  private lastDown: { ts: number; reason: string } | null = null;
  private startup: number | null = null;
  private startupClaimed = false;
  /** Per window: distinct reports this minute (repeats of one error are folded by the store and cost nothing). */
  private readonly rendererBudget = new Map<string, { windowStart: number; keys: Set<string> }>();
  /** IDX-82: when this version first ran (epoch ms); log lines before it stay out of a Report bundle. */
  readonly versionSince: number;

  constructor(private readonly d: MainObsDeps) {
    this.now = d.now ?? Date.now;
    this.logFile = new RotatingFile(join(d.dataDir, 'logs', OBSERVABILITY.log.mainFile), OBSERVABILITY.log, this.now);
    this.errors = new ErrorStore(join(d.dataDir, E.dir, E.file), { version: d.version, home: d.home, now: this.now });
    this.crashDir = join(d.dataDir, OBSERVABILITY.crashes.dir);
    mkdirSync(this.crashDir, { recursive: true });
    try { this.errors.compact(); } catch { /* a broken file is rewritten on the next add */ }
    this.versionSince = this.markVersion();
  }

  /** Reads (or, on the first run of a new version, writes) the logs folder's version marker. */
  private markVersion(): number {
    const file = join(this.d.dataDir, 'logs', OBSERVABILITY.log.versionSinceFile);
    try {
      const v = JSON.parse(readFileSync(file, 'utf8')) as { version?: unknown; since?: unknown };
      if (v.version === this.d.version && typeof v.since === 'number') return v.since;
    } catch { /* missing or broken: this run starts the version */ }
    const since = this.now();
    try {
      mkdirSync(join(this.d.dataDir, 'logs'), { recursive: true });
      writeFileSync(file, `${JSON.stringify({ version: this.d.version, since })}\n`);
    } catch { /* unwritable: still filter this run */ }
    return since;
  }

  logger(component: string): JsonLog {
    return createJsonLogger(this.logFile, component, { home: this.d.home, now: this.now, ...(this.d.echo ? { echo: this.d.echo } : {}) });
  }

  onNotice(cb: (n: ObsNotice) => void): () => void {
    this.listeners.add(cb);
    return () => { this.listeners.delete(cb); };
  }

  /** Saves an error record; `notify` also shows the calm notice in every window. */
  record(input: ErrorRecordInput, notify = false): ErrorRecord {
    let added: ErrorRecord | undefined;
    const r = this.errors.add(input, (rec) => { added = rec; });
    if (notify && added) {
      const root = added.component.split('.')[0] ?? added.component;
      const where = OBSERVABILITY.components[root] ?? root;
      for (const cb of this.listeners) {
        try { cb({ id: added.id, component: added.component, where, message: added.message }); } catch { /* one window failing never stops the rest */ }
      }
    }
    return r;
  }

  /** Main-process last-resort catches (uncaughtException / unhandledRejection): recorded, noticed, app keeps running. */
  fault(kind: 'uncaught' | 'unhandledRejection', err: unknown): void {
    this.record({ component: 'main', kind, ...describeError(err, this.d.home) }, true);
    this.incident('host-error', kind === 'uncaught' ? 'main-uncaught' : 'main-unhandled-rejection');
  }

  /** IDX-1846: one incident line for the host to keep (a short code, never text). */
  incident(kind: Parameters<typeof queueIncident>[1], code: string): void { queueIncident(this.d.dataDir, kind, code, this.now(), this.d.version); }

  /** IDX-1846: the host did not answer a watchdog ping (before it is replaced). */
  missedPing(): void { this.incident('host-missed-ping', 'ping-miss'); }

  /**
   * A renderer-reported error (boundary / window.onerror / unhandled rejection). At most `rendererReportsPerMinute`
   * DIFFERENT errors per window per minute; repeats of one are counted on its record (the store folds them). Past the
   * cap one "dropped" record per window counts what was lost. Returns false when dropped.
   */
  rendererError(windowId: string, e: { component: string; kind: string; message: string; stack?: string | undefined }, notify: boolean): boolean {
    const t = this.now();
    let b = this.rendererBudget.get(windowId);
    if (!b || t - b.windowStart > E.rendererBudgetWindowMs) { b = { windowStart: t, keys: new Set() }; this.rendererBudget.set(windowId, b); }
    const key = `${e.component}\u0000${e.kind}\u0000${e.message}`;
    if (!b.keys.has(key)) {
      if (b.keys.size >= E.rendererReportsPerMinute) {
        this.record({ component: 'renderer', kind: 'dropped', message: 'More window errors than the per-minute limit; extra ones were counted, not saved', context: { windowId } });
        return false;
      }
      b.keys.add(key);
      // IDX-1679: the first sight of each distinct error per window per minute also leaves one line in logs/main.jsonl
      // (the records file alone is not where a person reading the logs looks). Component, kind, message, stack: never chat text.
      this.logger('renderer')('error', `Window error in ${e.component} (${e.kind}): ${e.message}`, { windowId, err: Object.assign(new Error(e.message), { stack: e.stack ?? '' }) });
    }
    this.record({ component: `renderer.${e.component}`, kind: e.kind, message: e.message, ...(e.stack ? { stack: e.stack } : {}), context: { windowId } }, notify);
    this.incident('renderer-error', `${e.kind}.${errorClassOf(e.message)}`);
    return true;
  }

  /** The host process exited (supervisor): one record per exit, the restart counter, and a notice. */
  hostDown(reason: string, pid: number | undefined): void {
    this.restarts += 1;
    this.lastDown = { ts: this.now(), reason };
    this.incident('host-restart', /unresponsive/i.test(reason) ? 'unresponsive' : 'exit');
    this.record({ component: 'host', kind: 'exit', message: `Background service stopped (${reason}); restarting`, context: { reason, restarts: this.restarts, ...(pid === undefined ? {} : { pid }) } }, true);
  }

  /** A renderer / GPU / utility process died (Electron `render-process-gone` / `child-process-gone`). */
  processGone(component: string, reason: string, exitCode: number, notify: boolean): void {
    if (reason === 'clean-exit') return;
    const message = `${component} process ended: ${reason} (exit ${exitCode})`;
    // IDX-1710: also a line in logs/main.jsonl; the error record alone left the main log with no trace of why a window went blank.
    this.logger('main')('error', message, { reason, exitCode });
    this.record({ component, kind: 'gone', message, context: { reason, exitCode } }, notify);
  }

  /**
   * New crashpad minidumps since the last start become records ("crash"); the oldest beyond `maxDumps` are deleted.
   * `seen` (a small JSON list next to the records) keeps a dump from being reported twice.
   */
  scanCrashDumps(): number {
    const dumps = listDumps(this.crashDir);
    const seenFile = join(this.d.dataDir, E.dir, 'dumps-seen.json');
    let seen: string[] = [];
    try { seen = JSON.parse(readFileSync(seenFile, 'utf8')) as string[]; } catch { /* first run */ }
    const known = new Set(seen);
    let added = 0;
    for (const p of dumps) {
      const rel = relative(this.crashDir, p.path);
      if (known.has(rel)) continue;
      this.record({ component: 'crash', kind: 'minidump', message: `A process crashed; its crash report is kept locally (${OBSERVABILITY.crashes.dir}/${rel})`, ts: p.mtimeMs });
      known.add(rel);
      added++;
    }
    const sorted = [...dumps].sort((a, b) => b.mtimeMs - a.mtimeMs);
    for (const old of sorted.slice(OBSERVABILITY.crashes.maxDumps)) { try { unlinkSync(old.path); } catch { /* gone */ } }
    try { writeFileSync(seenFile, JSON.stringify([...known].slice(-E.dumpsSeenMax)), { mode: DATA_PERMISSIONS.fileMode }); } catch { /* best effort */ }
    return added;
  }

  /** The first window to ask gets the process start → interactive time (later windows get null). */
  claimStartup(): number | null {
    if (this.startupClaimed) return null;
    this.startupClaimed = true;
    this.startup = Math.round(this.d.uptimeMs());
    return this.startup;
  }

  get hostRestarts(): number { return this.restarts; }

  private diskCache: { totalBytes: number; parts: Array<{ label: string; bytes: number }> } | null = null;
  private diskRun: Promise<void> | null = null;
  private diskAt = 0;

  /**
   * Ticket 1751: the data folder can hold 150,000 files (65 GB measured); walking it synchronously froze the whole app for 8 to 13 s each time
   * Diagnostics opened. The walk now runs in the background (one at a time, async); this returns the last finished figures at once, with
   * `measuring` while a walk is running (the page asks again), and starts a new walk when the figures are older than `DISK_MAX_AGE_MS`.
   */
  private diskFigures(): MainDiagnostics['disk'] {
    if (this.diskRun === null && (this.diskCache === null || this.now() - this.diskAt > DISK_MAX_AGE_MS)) this.measureDisk();
    return { ...(this.diskCache ?? { totalBytes: 0, parts: [] }), ...(this.diskRun !== null ? { measuring: true } : {}) };
  }

  /** Resolves when the walk that is running (if any) has finished. */
  diskReady(): Promise<void> { return this.diskRun ?? Promise.resolve(); }

  private measureDisk(): void {
    const root = this.d.dataDir;
    const labels: Array<[string, string]> = [['Logs', 'logs'], ['Diagnostics', E.dir], ['Crash reports', OBSERVABILITY.crashes.dir], ['Chats with no project', 'sandboxes'], ['Screenshots', 'screenshots']];
    this.diskRun = (async () => {
      try {
        const u = await folderUsageAsync(root, labels.map(([, rel]) => rel));
        const dbBytes = ['idx.db', 'idx.db-wal', 'idx.db-shm'].reduce((n, f) => { try { return n + statSync(join(root, f)).size; } catch { return n; } }, 0);
        const parts = [{ label: 'Database', bytes: dbBytes }, ...labels.map(([label, rel]) => ({ label, bytes: u.groups[rel] ?? 0 }))];
        this.diskCache = { totalBytes: u.total, parts: [...parts, { label: 'Other', bytes: Math.max(0, u.total - parts.reduce((n, p) => n + p.bytes, 0)) }] };
        this.diskAt = this.now();
      } catch { /* keep the last figures */ } finally { this.diskRun = null; }
    })();
  }

  diagnostics(): MainDiagnostics {
    const root = this.d.dataDir;
    const disk = this.diskFigures();
    return {
      app: this.d.app, runtime: this.d.runtime, os: this.d.os,
      dataDir: redact(root, { home: this.d.home }),
      main: { pid: process.pid, uptimeMs: Math.round(this.d.uptimeMs()), rssBytes: this.d.rssBytes() },
      host: { pid: this.d.hostPid() ?? null, restarts: this.restarts, lastDown: this.lastDown },
      startupMs: this.startup,
      disk,
      crashDumps: listDumps(this.crashDir).length,
      logs: this.logFiles().map((p) => ({ name: relative(join(root, 'logs'), p), bytes: safeSize(p) })),
      errors: this.errors.list(E.shown),
      errorsThisWeek: this.errors.countSince(weekStart(this.now(), OBSERVABILITY.metrics.weekDays)),
    };
  }

  /** Every log file (live + rotated), newest first per log. */
  logFiles(): string[] {
    const dir = join(this.d.dataDir, 'logs');
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((n) => /\.(jsonl|log)(\.\d+)?$/.test(n)).sort().map((n) => join(dir, n));
  }

  /**
   * IDX-1419: a log for the in-app log view. Only a file that is in the logs folder listing (no path from the window is
   * ever joined unchecked), redacted like the bundle, lines from earlier versions kept (the view is local, nothing leaves).
   */
  readLog(name: string): LogRead {
    const files = this.logFiles().map((p) => basename(p));
    if (!isLogName(name) || !files.includes(name)) return { name, text: '', bytes: 0, found: false, cut: false, files };
    const bytes = safeSize(join(this.d.dataDir, 'logs', name));
    const text = this.logTail(name, { tailBytes: OBSERVABILITY.viewer.tailBytes, keepOlder: true });
    return { name, text, bytes, found: true, cut: bytes > OBSERVABILITY.viewer.tailBytes, files };
  }

  /** The newest part of a live log, redacted again (the raw host.log is not written through the redactor). */
  logTail(name: string, opts: { tailBytes?: number; keepOlder?: boolean } = {}): string {
    const text = readTail(join(this.d.dataDir, 'logs', name), opts.tailBytes ?? OBSERVABILITY.bundle.logTailBytes);
    // JSON lines are redacted value by value (so every line stays valid JSON); other lines as text.
    // IDX-82: lines an earlier version wrote (timestamped before this version first ran) are left out.
    const out: string[] = [];
    for (const line of text.split('\n')) {
      if (!line.startsWith('{')) { out.push(redact(line, { home: this.d.home })); continue; }
      try {
        const v = JSON.parse(line) as { ts?: unknown };
        if (!opts.keepOlder && typeof v.ts === 'string' && Date.parse(v.ts) < this.versionSince) continue;
        out.push(JSON.stringify(scrubConfig(v, this.d.home)));
      } catch { out.push(redact(line, { home: this.d.home })); }
    }
    return out.join('\n');
  }
}

/** Local midnight `days - 1` calendar days before `now` (DST-safe: steps by date, not by 24 h). */
export function weekStart(now: number, days: number): number {
  const d = new Date(now);
  d.setHours(0, 0, 0, 0);
  d.setDate(d.getDate() - (days - 1));
  return d.getTime();
}

function safeSize(p: string): number { try { return statSync(p).size; } catch { return 0; } }

function listDumps(dir: string): Array<{ path: string; mtimeMs: number }> {
  const out: Array<{ path: string; mtimeMs: number }> = [];
  const walk = (d: string, depth: number): void => {
    if (depth > 4) return;
    let names: string[] = [];
    try { names = readdirSync(d); } catch { return; }
    for (const n of names) {
      const p = join(d, n);
      let st;
      try { st = statSync(p); } catch { continue; }
      if (st.isDirectory()) walk(p, depth + 1);
      else if (n.endsWith('.dmp')) out.push({ path: p, mtimeMs: st.mtimeMs });
    }
  };
  walk(dir, 0);
  return out;
}
