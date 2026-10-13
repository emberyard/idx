import { spawn } from 'node:child_process';
import { mkdirSync } from 'node:fs';
import { OBSERVABILITY } from '@idx/protocol/config';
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

export interface HostSpawner {
  spawn(cmd: HostCommand): ChildLike;
  /** Last output lines of the most recent child (the host never prints its token). */
  tail(): string[];
}

/**
 * Spawns the host with stdout/stderr appended to a log file, rotated by size and age (IDX-67, OBSERVABILITY.log).
 * Spawn errors surface as the child's 'error'.
 */
export function createHostSpawner(logPath: string, tailLines: number): HostSpawner {
  mkdirSync(dirname(logPath), { recursive: true });
  const out = new RotatingFile(logPath, OBSERVABILITY.log);
  let tail = new LineTail(tailLines);
  return {
    spawn(cmd) {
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
    tail: () => tail.get(),
  };
}
