import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { UPDATE_SKIPPED_KEY } from '@idx/protocol/config-desktop';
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
});
