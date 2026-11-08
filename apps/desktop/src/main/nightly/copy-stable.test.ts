import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { appIdentity } from '@idx/protocol/config';
import { CopyStableError, copyStableData } from './copy-stable';

const root = () => join(tmpdir(), `idx-copy-${Date.now()}-${Math.random().toString(16).slice(2)}`);

describe('copy stable data into nightly (IDX-1113)', () => {
  it('copies and leaves the source in place', () => {
    const home = root();
    const source = join(home, appIdentity('prod').dataDirName);
    const dest = join(home, appIdentity('nightly').dataDirName);
    mkdirSync(source, { recursive: true });
    writeFileSync(join(source, 'idx.db'), 'conversations');
    const result = copyStableData(source, dest);
    expect(result.copied).toEqual(['idx.db']);
    expect(readFileSync(join(dest, 'idx.db'), 'utf8')).toBe('conversations');
    expect(readFileSync(join(source, 'idx.db'), 'utf8')).toBe('conversations');
  });

  it('does not replace a nightly file unless asked, and never accepts the stable folder as the destination', () => {
    const home = root();
    const source = join(home, appIdentity('prod').dataDirName);
    const dest = join(home, appIdentity('nightly').dataDirName);
    mkdirSync(source, { recursive: true });
    mkdirSync(dest, { recursive: true });
    writeFileSync(join(source, 'idx.db'), 'new');
    writeFileSync(join(dest, 'idx.db'), 'keep');
    expect(copyStableData(source, dest).kept).toEqual(['idx.db']);
    expect(readFileSync(join(dest, 'idx.db'), 'utf8')).toBe('keep');
    expect(copyStableData(source, dest, true).copied).toEqual(['idx.db']);
    expect(readFileSync(join(source, 'idx.db'), 'utf8')).toBe('new');
    expect(() => copyStableData(source, source)).toThrow(CopyStableError);
    expect(() => copyStableData(source, join(home, appIdentity('dev').dataDirName))).toThrow(appIdentity('nightly').dataDirName);
  });
});
