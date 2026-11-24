import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UPDATE_SKIPPED_KEY } from '@idx/protocol/config-desktop';
import type { AtomicIo } from '../atomic-write';
import { readSkippedVersion, writeSkippedVersion } from './prefs';

describe('skipped update version (IDX-226)', () => {
  let dir: string;
  beforeEach(() => { dir = mkdtempSync(join(tmpdir(), 'idx-prefs-')); });
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('round-trips under the update.skippedVersion key', () => {
    const f = join(dir, 'nested', 'update-prefs.json');
    expect(readSkippedVersion(f)).toBeUndefined();
    writeSkippedVersion(f, '0.1.23');
    expect(readSkippedVersion(f)).toBe('0.1.23');
    expect(UPDATE_SKIPPED_KEY).toBe('update.skippedVersion');
  });
  it('a damaged file means nothing is skipped', () => {
    const f = join(dir, 'p.json');
    writeFileSync(f, '{nope');
    expect(readSkippedVersion(f)).toBeUndefined();
    writeFileSync(f, JSON.stringify({ [UPDATE_SKIPPED_KEY]: 5 }));
    expect(readSkippedVersion(f)).toBeUndefined();
  });
  it('a crash while replacing the file leaves the previous skip', () => {
    const f = join(dir, 'p.json');
    const files = new Map<string, string>();
    let crash = false;
    const io: AtomicIo = {
      mkdirSync() {},
      writeFileSync(path, data) {
        if (path === f) { files.set(path, '{'); throw new Error('torn'); }
        files.set(path, data);
      },
      renameSync(from, to) {
        if (crash) throw new Error('crash');
        const data = files.get(from);
        if (data === undefined) throw new Error('no tmp');
        files.set(to, data);
      },
    };
    writeSkippedVersion(f, '1.2.3', io);
    expect(files.get(f)).toContain('1.2.3');
    crash = true;
    writeSkippedVersion(f, '9.9.9', io);
    expect(files.get(f)).toContain('1.2.3');
    expect(files.get(f)).not.toContain('9.9.9');
    expect(files.get(f)).not.toBe('{');
  });
});
