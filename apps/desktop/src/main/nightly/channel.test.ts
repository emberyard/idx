import { mkdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { NIGHTLY_CHANNEL } from '@idx/protocol/config';
import { applyFailure, channelDir } from './channel';

const home = () => { const h = join(tmpdir(), `idx-1363-${Date.now()}-${Math.random().toString(16).slice(2)}`); mkdirSync(channelDir(h), { recursive: true }); return h; };
const write = (h: string, v: unknown) => writeFileSync(join(channelDir(h), NIGHTLY_CHANNEL.applyResultFile), JSON.stringify(v));

describe('applyFailure (IDX-1363: the update pill says why a Restart did not install)', () => {
  it('reports a refused apply of the staged build', () => {
    const h = home();
    write(h, { sha: 'abc', at: 7, ok: false, why: 'Nightly did not close.' });
    expect(applyFailure(h, 'abc')).toEqual({ sha: 'abc', at: 7, why: 'Nightly did not close.' });
  });
  it('ignores a success, another build, nothing staged, a missing or broken file', () => {
    const h = home();
    expect(applyFailure(h, 'abc')).toBeNull();
    write(h, { sha: 'abc', at: 7, ok: true });
    expect(applyFailure(h, 'abc')).toBeNull();
    write(h, { sha: 'old', at: 7, ok: false, why: 'x' });
    expect(applyFailure(h, 'abc')).toBeNull();
    expect(applyFailure(h, undefined)).toBeNull();
    writeFileSync(join(channelDir(h), NIGHTLY_CHANNEL.applyResultFile), '{');
    expect(applyFailure(h, 'abc')).toBeNull();
  });
});
