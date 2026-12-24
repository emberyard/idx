import { spawn } from 'node:child_process';
import { closeSync, copyFileSync, mkdirSync, openSync, readSync, statSync, truncateSync } from 'node:fs';
import { DATA_PERMISSIONS, OBSERVABILITY } from '@idx/protocol/config';
import { RotatingFile } from '@idx/protocol/log-file';
import { dirname } from 'node:path';
import type { HostCommand } from '../paths';
import type { ChildLike } from './supervisor';

/** Keeps the last N lines written to it (for the "host failed to start" dialog). */
export class LineTail {
  private lines: string[] = [];
  private partial = '';
  constructor(private readonly max: number) {}
  push(chunk: string): void {
    const parts = (this.partial + chunk).split(/\r?\n/);
    this.partial = parts.pop() ?? '';
    this.lines.push(...parts.filter((l) => l.trim() !== ''));
    if (this.lines.length > this.max) this.lines = this.lines.slice(-this.max);
  }
  get(): string[] {
    return this.partial.trim() === '' ? [...this.lines] : [...this.lines, this.partial].slice(-this.max);
  }
}

/** Most of the log file read for the "failed to start" screen. */
const TAIL_BYTES = 64 * 1024;

export interface HostSpawner {
  spawn(cmd: HostCommand): ChildLike;
  /** Last output lines of the most recent child (the host never prints its token). */
  tail(): string[];
  /** IDX-1838: a host that writes to the log file itself cannot rotate it: past the size limit the text moves to `.1` and the file starts over. */
  trim(): void;
}

/**
 * Spawns the host with stdout/stderr appended to a log file, rotated by size and age (IDX-67, OBSERVABILITY.log).
 * Spawn errors surface as the child's 'error'.
 */
export function createHostSpawner(logPath: string, tailLines: number): HostSpawner {
  mkdirSync(dirname(logPath), { recursive: true });
  const out = new RotatingFile(logPath, OBSERVABILITY.log);
  let tail = new LineTail(tailLines);
  /** Where a detached child's own output starts in the log file; null = the last child writes through this process. */
  let from: number | null = null;
  const sizeNow = (): number => { try { return statSync(logPath).size; } catch { return 0; } };
  const trim = (): void => {
    if (sizeNow() <= OBSERVABILITY.log.maxBytes) return;
    try { copyFileSync(logPath, `${logPath}.1`); truncateSync(logPath, 0); if (from !== null) from = 0; } catch { /* the next look tries again */ }
  };
  const readFrom = (start: number): string[] => {
    const lines = new LineTail(tailLines);
    let fd: number | undefined;
    try {
      const size = sizeNow();
      const at = Math.max(start, size - TAIL_BYTES);
      const buf = Buffer.alloc(Math.max(0, size - at));
      fd = openSync(logPath, 'r');
      lines.push(buf.subarray(0, readSync(fd, buf, 0, buf.length, at)).toString('utf8'));
    } catch { /* no output to show */ } finally { if (fd !== undefined) closeSync(fd); }
    return lines.get();
  };
  /** The child outlives this process, so it writes to the file itself (append mode) and leads its own process group. */
  const spawnDetached = (cmd: HostCommand): ChildLike => {
    trim();
    from = sizeNow();
    const fd = openSync(logPath, 'a', DATA_PERMISSIONS.fileMode);
    try {
      const child = spawn(cmd.command, cmd.args, { env: { ...process.env, ...cmd.env }, stdio: ['pipe', fd, fd], detached: true });
      child.on('error', (err) => { tail.push(`spawn error: ${err.message}\n`); });
      child.stdin?.on('error', () => { /* the child died first: its exit is handled by the supervisor */ });
      child.stdin?.end(cmd.stdin ?? '');
      child.unref();
      return child;
    } finally { closeSync(fd); }
  };
  return {
    spawn(cmd) {
      if (cmd.detached === true) { tail = new LineTail(tailLines); return spawnDetached(cmd); }
      from = null;
      tail = new LineTail(tailLines);
      const current = tail;
      const child = spawn(cmd.command, cmd.args, { env: { ...process.env, ...cmd.env }, stdio: [cmd.stdin === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'] });
      if (cmd.stdin !== undefined) {
        child.stdin?.on('error', () => { /* the child died first: its exit is handled by the supervisor */ });
        child.stdin?.end(cmd.stdin);
      }
      // Always listen: an unhandled 'error' (ENOENT/EACCES) would crash the main process.
      child.on('error', (err) => { current.push(`spawn error: ${err.message}\n`); });
      for (const stream of [child.stdout, child.stderr]) {
        stream?.on('data', (b: Buffer) => {
          const text = b.toString('utf8');
          current.push(text);
          out.append(text.replace(/\n$/, ''));
        });
      }
      return child;
    },
    tail: () => (from === null ? tail.get() : [...readFrom(from), ...tail.get()].slice(-tailLines)),
    trim,
  };
}
