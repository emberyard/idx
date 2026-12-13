import { createHash } from 'node:crypto';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { openDatabase, type Db } from '../src/db/database.js';
import type { ChatFile } from '../src/recall/sources.js';
import { FileArchive } from '../src/usage/file-archive.js';
import { FileScan } from '../src/usage/file-scan.js';
import { MessageLedger } from '../src/usage/message-ledger.js';

// IDX-1681: the 30-minute passes of the usage reader and the archive walk every chat file the Mac has. A file that has not changed used to be skipped with no
// pause at all, so a long list was one unbroken stretch of the host's single thread. The walk must give the thread back every `work.sliceMs`.
const N = 60_000;
const keyOf = (path: string): string => createHash('sha1').update(path).digest('hex').slice(0, 20);
const T0 = Date.UTC(2026, 11, 1);

let dir = '';
let db: Db;
let files: ChatFile[] = [];

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'idx-pass-yields-'));
  db = openDatabase(':memory:');
  files = Array.from({ length: N }, (_, i) => ({ cli: 'claude' as const, path: `/fake/claude/projects/p${i % 300}/${i}.jsonl`, format: 'claude' as const, whole: false, size: 1000 + i, mtimeMs: T0 + i, ino: i, nativeId: `s${i}`, folder: '', agent: false }));
  const cur = db.prepare("INSERT INTO usage_file_cursor (file_key, agent, ino, size, mtime_ms, read_offset, head_sum, lines_too_long, seen_at) VALUES (?, 'claude', ?, ?, ?, ?, 'x', 0, ?)");
  const arc = db.prepare("INSERT INTO usage_archive (source_key, version, agent, rel_name, bytes, sha256, first_at, updated_at) VALUES (?, 1, 'claude', ?, ?, 'x', ?, ?)");
  db.transaction(() => { for (const f of files) { const k = keyOf(f.path); cur.run(k, f.ino, f.size, f.mtimeMs, f.size, T0); arc.run(k, `claude/${k}`, f.size, T0, T0); } })();
}, 60_000);

afterAll(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });

/** A pause that records the longest stretch of work between two pauses. */
function stretches(): { sleep: (ms: number) => Promise<void>; calls: () => number; longest: () => number; begin: () => void } {
  let calls = 0; let longest = 0; let at = performance.now();
  return {
    sleep: () => { calls++; const n = performance.now(); longest = Math.max(longest, n - at); return new Promise<void>((r) => { setImmediate(() => { at = performance.now(); r(); }); }); },
    calls: () => calls, longest: () => longest, begin: () => { at = performance.now(); },
  };
}

describe('the usage passes give the thread back while walking unchanged files', () => {
  it('the file reader pauses between slices of an unchanged list', async () => {
    const s = stretches();
    const ledger = new MessageLedger({ db, now: () => T0, enabled: () => true, log: () => undefined });
    const scan = new FileScan({ db, ledger, now: () => T0, log: () => undefined, homes: () => { throw new Error('no real home'); }, list: () => Promise.resolve(files), sleep: s.sleep, busy: () => false });
    s.begin();
    const r = await scan.passNow();
    expect(r.files).toBe(0); // nothing changed: every file was skipped by its cursor
    expect(s.calls()).toBeGreaterThan(3); // before IDX-1681 this was 0: one stretch for the whole list
    expect(s.longest()).toBeLessThan(60);
  });

  it('the archive pauses between slices of an unchanged list', async () => {
    const s = stretches();
    const arch = new FileArchive({ db, dataDir: dir, now: () => T0, log: () => undefined, homes: () => { throw new Error('no real home'); }, enabled: () => true, capBytes: () => 1e12, list: () => Promise.resolve(files), sleep: s.sleep, busy: () => false });
    s.begin();
    const r = await arch.passNow();
    expect(r.files).toBe(0);
    expect(s.calls()).toBeGreaterThan(3);
    expect(s.longest()).toBeLessThan(60);
  });
});
