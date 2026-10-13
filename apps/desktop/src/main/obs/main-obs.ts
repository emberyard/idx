import { existsSync, mkdirSync, readFileSync, readdirSync, statSync, unlinkSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { DATA_PERMISSIONS, OBSERVABILITY } from '@idx/protocol/config';
import { ErrorStore, RotatingFile, createJsonLogger, folderBytes, readTail, type JsonLog } from '@idx/protocol/log-file';
import { describeError, redact, type ErrorRecord, type ErrorRecordInput } from '@idx/protocol/observability';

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
  disk: { totalBytes: number; parts: Array<{ label: string; bytes: number }> };
  crashDumps: number;
  logs: Array<{ name: string; bytes: number }>;
  errors: ErrorRecord[];
}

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
  private readonly rendererBudget = new Map<string, { windowStart: number; count: number }>();

  constructor(private readonly d: MainObsDeps) {
    this.now = d.now ?? Date.now;
    this.logFile = new RotatingFile(join(d.dataDir, 'logs', OBSERVABILITY.log.mainFile), OBSERVABILITY.log, this.now);
    this.errors = new ErrorStore(join(d.dataDir, E.dir, E.file), { version: d.version, home: d.home, now: this.now });
    this.crashDir = join(d.dataDir, OBSERVABILITY.crashes.dir);
    mkdirSync(this.crashDir, { recursive: true });
    try { this.errors.compact(); } catch { /* a broken file is rewritten on the next add */ }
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
  }

  /**
   * A renderer-reported error (boundary / window.onerror / unhandled rejection). Capped per window per minute, so a
   * render loop cannot flood the disk. Returns false when dropped.
   */
  rendererError(windowId: string, e: { component: string; kind: string; message: string; stack?: string | undefined }, notify: boolean): boolean {
    const t = this.now();
    const b = this.rendererBudget.get(windowId);
    if (!b || t - b.windowStart > E.rendererBudgetWindowMs) this.rendererBudget.set(windowId, { windowStart: t, count: 1 });
    else if (++b.count > E.rendererReportsPerMinute) return false;
    this.record({ component: `renderer.${e.component}`, kind: e.kind, message: e.message, ...(e.stack ? { stack: e.stack } : {}), context: { windowId } }, notify);
    return true;
  }

  /** The host process exited (supervisor): one record per exit, the restart counter, and a notice. */
  hostDown(reason: string, pid: number | undefined): void {
    this.restarts += 1;
    this.lastDown = { ts: this.now(), reason };
    this.record({ component: 'host', kind: 'exit', message: `Background service stopped (${reason}); restarting`, context: { reason, restarts: this.restarts, ...(pid === undefined ? {} : { pid }) } }, true);
  }

  /** A renderer / GPU / utility process died (Electron `render-process-gone` / `child-process-gone`). */
  processGone(component: string, reason: string, exitCode: number, notify: boolean): void {
    if (reason === 'clean-exit') return;
    this.record({ component, kind: 'gone', message: `${component} process ended: ${reason} (exit ${exitCode})`, context: { reason, exitCode } }, notify);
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

  diagnostics(): MainDiagnostics {
    const root = this.d.dataDir;
    const part = (label: string, rel: string): { label: string; bytes: number } => ({ label, bytes: folderBytes(join(root, rel)) });
    const dbBytes = ['idx.db', 'idx.db-wal', 'idx.db-shm'].reduce((n, f) => { try { return n + statSync(join(root, f)).size; } catch { return n; } }, 0);
    const parts = [
      { label: 'Database', bytes: dbBytes },
      part('Logs', 'logs'),
      part('Diagnostics', E.dir),
      part('Crash reports', OBSERVABILITY.crashes.dir),
      part('Quick chats', 'sandboxes'),
      part('Screenshots', 'screenshots'),
    ];
    const totalBytes = folderBytes(root);
    return {
      app: this.d.app, runtime: this.d.runtime, os: this.d.os,
      dataDir: redact(root, { home: this.d.home }),
      main: { pid: process.pid, uptimeMs: Math.round(this.d.uptimeMs()), rssBytes: this.d.rssBytes() },
      host: { pid: this.d.hostPid() ?? null, restarts: this.restarts, lastDown: this.lastDown },
      startupMs: this.startup,
      disk: { totalBytes, parts: [...parts, { label: 'Other', bytes: Math.max(0, totalBytes - parts.reduce((n, p) => n + p.bytes, 0)) }] },
      crashDumps: listDumps(this.crashDir).length,
      logs: this.logFiles().map((p) => ({ name: relative(join(root, 'logs'), p), bytes: safeSize(p) })),
      errors: this.errors.list(E.shown),
    };
  }

  /** Every log file (live + rotated), newest first per log. */
  logFiles(): string[] {
    const dir = join(this.d.dataDir, 'logs');
    if (!existsSync(dir)) return [];
    return readdirSync(dir).filter((n) => /\.(jsonl|log)(\.\d+)?$/.test(n)).sort().map((n) => join(dir, n));
  }

  /** The newest part of a live log, redacted again (the raw host.log is not written through the redactor). */
  logTail(name: string): string {
    return redact(readTail(join(this.d.dataDir, 'logs', name), OBSERVABILITY.bundle.logTailBytes), { home: this.d.home });
  }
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
