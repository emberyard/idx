import { execFileSync } from 'node:child_process';
import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { QUICK_ENTRY, quickAccelerator, type QuickKeyState } from '@idx/protocol/config-quick-entry';
import type { Log } from '../log';

/**
 * ticket 1908: the one global key. macOS lets two apps register the same key and tells neither (measured on macOS 27.2 with Electron 44.7: both
 * `register` calls answer true), so the installed flavours keep apart through a small claim file in each one's own data folder: the later app
 * reads the other's, sees a live process holding the key, and says so instead of opening a second panel.
 */
export interface Claim { pid: number; exe: string; app: string; keys: string; at: number }

export interface QuickKeyDeps {
  dataDir: string;
  /** The other flavours' data folders (read only). */
  otherDataDirs: readonly string[];
  appName: string;
  shortcuts: { register(accelerator: string, cb: () => void): boolean; unregister(accelerator: string): void };
  onPress(): void;
  onChange(s: QuickKeyState): void;
  log: Log;
}

const readClaim = (dir: string): Claim | null => {
  try {
    const c = JSON.parse(readFileSync(join(dir, QUICK_ENTRY.claimFile), 'utf8')) as Partial<Claim>;
    return typeof c.pid === 'number' && typeof c.exe === 'string' && typeof c.app === 'string' && typeof c.keys === 'string' && typeof c.at === 'number' ? (c as Claim) : null;
  } catch { return null; }
};
/** The process that wrote the claim still runs (a pid given to another program after a crash does not count). */
const alive = (c: Claim): boolean => {
  try { process.kill(c.pid, 0); } catch { return false; }
  try { return execFileSync('/bin/ps', ['-p', String(c.pid), '-o', 'comm='], { encoding: 'utf8', timeout: 2000 }).trim() === c.exe; } catch { return false; }
};

export class QuickKey {
  private held: string | null = null;
  private wanted: string | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private now: QuickKeyState = { keys: null, state: 'off' };

  constructor(private readonly d: QuickKeyDeps) {}

  get state(): QuickKeyState { return this.now; }

  /** The key the person chose (null = none). Safe to call again with the same one. */
  want(keys: string | null): void {
    if (keys === this.wanted && this.now.state === 'on') return;
    this.wanted = keys;
    this.apply();
  }

  /** Look again after another copy of the app held the key. */
  retry(): void { if (this.now.state === 'taken' || this.now.state === 'refused') this.apply(); }

  release(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (this.held !== null) this.d.shortcuts.unregister(this.held);
    this.held = null;
    if (readClaim(this.d.dataDir)?.pid === process.pid) rmSync(join(this.d.dataDir, QUICK_ENTRY.claimFile), { force: true });
  }

  private apply(): void {
    this.release();
    const next = this.take();
    if (next.state === 'taken') { this.timer = setInterval(() => this.retry(), QUICK_ENTRY.retryMs); this.timer.unref(); }
    const before = this.now;
    this.now = next;
    if (before.state === next.state && before.keys === next.keys && before.by === next.by) return;
    this.d.log(next.state === 'refused' ? 'warn' : 'info', `quick entry key ${next.keys ?? 'none'}: ${next.state}${next.by ? ` (${next.by})` : ''}`);
    this.d.onChange(next);
  }

  private take(): QuickKeyState {
    const keys = this.wanted;
    if (keys === null) return { keys, state: 'off' };
    const accelerator = quickAccelerator(keys);
    if (accelerator === null) return { keys, state: 'refused' };
    const mine: Claim = { pid: process.pid, exe: process.execPath, app: this.d.appName, keys, at: Date.now() };
    const file = join(this.d.dataDir, QUICK_ENTRY.claimFile);
    try { writeFileSync(file, JSON.stringify(mine), { mode: 0o600 }); } catch (err) { this.d.log('warn', `quick entry claim not written: ${String(err)}`); }
    // Read after writing: of two apps starting together the later claim gives way.
    const other = this.d.otherDataDirs.map(readClaim).find((c): c is Claim => c !== null && c.pid !== process.pid && c.keys === keys && c.at <= mine.at && alive(c));
    if (other) { rmSync(file, { force: true }); return { keys, state: 'taken', by: other.app }; }
    let ok = false;
    try { ok = this.d.shortcuts.register(accelerator, () => this.d.onPress()); } catch (err) { this.d.log('warn', `quick entry key: ${String(err)}`); }
    if (!ok) { rmSync(file, { force: true }); return { keys, state: 'refused' }; }
    this.held = accelerator;
    return { keys, state: 'on' };
  }
}
