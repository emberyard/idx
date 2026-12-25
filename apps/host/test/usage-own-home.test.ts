import { homedir } from 'node:os';
import { describe, expect, it } from 'vitest';
import { USAGE_READERS } from '@idx/protocol/config';
import { read } from '../src/usage-readers/agy.js';
import { ownHomeBlocked, runIn } from '../src/usage-readers/run.js';

describe('ticket 2021: a background usage check never runs under a HOME of its own on macOS', () => {
  it('only another HOME on macOS is refused', () => {
    expect(ownHomeBlocked('/data/accounts/a/home', 'darwin', '/Users/r')).toBe(true);
    expect(ownHomeBlocked('/Users/r', 'darwin', '/Users/r')).toBe(false);
    expect(ownHomeBlocked(undefined, 'darwin', '/Users/r')).toBe(false);
    expect(ownHomeBlocked('/data/accounts/a/home', 'linux', '/Users/r')).toBe(false);
  });
  it.runIf(process.platform === 'darwin')('nothing is started, and the account says why', async () => {
    const started = await runIn('/tmp/idx-2021-home')('/bin/sh', ['-c', 'echo started'], 2000);
    expect(started).toMatchObject({ stdout: '', error: 'own-home' });
    expect(await read({ home: '/tmp/idx-2021-home', bin: '/bin/echo' })).toEqual({ error: USAGE_READERS.agy.ownHome });
    expect((await runIn(homedir())('/bin/echo', ['ok'], 2000)).stdout.trim()).toBe('ok');
  });
});
