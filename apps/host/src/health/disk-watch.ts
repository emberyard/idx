import { statfsSync } from 'node:fs';
import { Worker } from 'node:worker_threads';
import { DISK_SPACE } from '@idx/protocol/config-disk-space';

/**
 * ticket 1867: the one low-disk check. Cheap (one statfs) on a slow timer and after a failed write. While space is low it tells the
 * windows, with what the app itself keeps (measured in a worker thread, cached). Read only: it never deletes or moves anything.
 */

export interface AppSizes { total: number; parts: Array<{ label: string; bytes: number }> }
export interface DiskNotice { level: 'low' | 'very-low'; freeBytes: number; appBytes: number | null; parts: AppSizes['parts'] }

export function readFreeBytes(dir: string): number | null {
  try { const s = statfsSync(dir); return s.bavail * s.bsize; } catch { return null; }
}

/** Allocated bytes per top-level name. Links are not followed. */
const WALK = `
const { parentPort, workerData } = require('node:worker_threads');
const { readdirSync, lstatSync } = require('node:fs');
const { join } = require('node:path');
const size = (start) => {
  let total = 0;
  const stack = [start];
  while (stack.length) {
    const p = stack.pop();
    try {
      const s = lstatSync(p);
      total += s.blocks * 512;
      if (s.isDirectory()) for (const n of readdirSync(p)) stack.push(join(p, n));
    } catch {}
  }
  return total;
};
const out = {};
try { for (const n of readdirSync(workerData.dir)) out[n] = size(join(workerData.dir, n)); } catch {}
parentPort.postMessage(out);
`;

export function measureAppSizes(dir: string): Promise<AppSizes> {
  return new Promise((resolve, reject) => {
    const w = new Worker(WALK, { eval: true, workerData: { dir } });
    w.unref();
    w.once('message', (top: Record<string, number>) => { resolve(groupSizes(top)); void w.terminate(); });
    w.once('error', reject);
    w.once('exit', (code) => { if (code !== 0) reject(new Error(`size thread ended with ${code}`)); });
  });
}

export function groupSizes(top: Readonly<Record<string, number>>): AppSizes {
  const by = new Map<string, number>();
  let total = 0;
  for (const [name, bytes] of Object.entries(top)) {
    const label = DISK_SPACE.folders[name] ?? DISK_SPACE.otherFolder;
    by.set(label, (by.get(label) ?? 0) + bytes);
    total += bytes;
  }
  const parts = [...by].map(([label, bytes]) => ({ label, bytes })).filter((p) => p.label !== DISK_SPACE.otherFolder).sort((a, b) => b.bytes - a.bytes);
  return { total, parts: parts.slice(0, DISK_SPACE.parts) };
}

export interface DiskWatchDeps {
  dataDir: string;
  now: () => number;
  log: (msg: string, err?: unknown) => void;
  broadcast: (n: DiskNotice) => void;
  free?: ((dir: string) => number | null) | undefined;
  measure?: ((dir: string) => Promise<AppSizes>) | undefined;
}

export class DiskWatch {
  #sizes: { at: number; value: AppSizes } | null = null;
  #level: DiskNotice['level'] | null = null;
  #askedAt = Number.NEGATIVE_INFINITY;
  #first: ReturnType<typeof setTimeout> | undefined;
  #timer: ReturnType<typeof setInterval> | undefined;

  constructor(private readonly d: DiskWatchDeps) {}

  #free(): number | null { return (this.d.free ?? readFreeBytes)(this.d.dataDir); }

  /** True while free space is under the notice line. Unknown is not low. */
  low(): boolean {
    const free = this.#free();
    return free !== null && free < DISK_SPACE.noticeBytes;
  }

  async check(): Promise<void> {
    const free = this.#free();
    if (free === null || free >= DISK_SPACE.noticeBytes) { this.#level = null; return; }
    const level = free < DISK_SPACE.strongBytes ? 'very-low' : 'low';
    if (level !== this.#level) this.d.log(`disk space ${level}: ${(free / 1e9).toFixed(1)} GB free`);
    this.#level = level;
    if (!this.#sizes || this.d.now() - this.#sizes.at >= DISK_SPACE.sizesMaxAgeMs) {
      try { this.#sizes = { at: this.d.now(), value: await (this.d.measure ?? measureAppSizes)(this.d.dataDir) }; }
      catch (err) { this.d.log('could not measure the app folder', err); }
    }
    this.d.broadcast({ level, freeBytes: free, appBytes: this.#sizes?.value.total ?? null, parts: this.#sizes?.value.parts ?? [] });
  }

  /** A write failed: look now (not more than once a minute). */
  writeFailed(): void {
    if (this.d.now() - this.#askedAt < DISK_SPACE.writeFailedEveryMs) return;
    this.#askedAt = this.d.now();
    void this.check().catch((err: unknown) => this.d.log('disk check failed', err));
  }

  start(): void {
    if (this.#first || this.#timer) return;
    const run = (): void => { void this.check().catch((err: unknown) => this.d.log('disk check failed', err)); };
    this.#first = setTimeout(run, DISK_SPACE.firstCheckMs);
    this.#first.unref?.();
    this.#timer = setInterval(run, DISK_SPACE.checkEveryMs);
    this.#timer.unref?.();
  }

  stop(): void {
    if (this.#first) clearTimeout(this.#first);
    if (this.#timer) clearInterval(this.#timer);
    this.#first = undefined;
    this.#timer = undefined;
  }
}
