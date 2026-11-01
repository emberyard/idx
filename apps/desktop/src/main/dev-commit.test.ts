import { describe, expect, it } from 'vitest';
import { DEV_MARKER } from '@idx/protocol/config';
import { loadDevCommit, parseDevCommit } from './dev-commit';

describe('dev commit (IDX-773)', () => {
  it('keeps seven characters and the commit time', () => {
    expect(parseDevCommit('abcdef123456\n', '1700000000\n')).toEqual({ short: 'abcdef1', at: 1_700_000_000 * DEV_MARKER.secondMs });
  });
  it('rejects a short or non-hex rev and a bad time', () => {
    expect(parseDevCommit('abc', '1700000000')).toBeNull();
    expect(parseDevCommit('zzzzzzz', '1700000000')).toBeNull();
    expect(parseDevCommit('abcdef1', 'nope')).toBeNull();
  });
  it('does not run git for a prod build', () => {
    expect(loadDevCommit('prod', '/no/such/dir')).toBeNull();
  });
});
