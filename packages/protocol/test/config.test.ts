import { describe, expect, it } from 'vitest';
import {
  APP_ID, PRODUCT_NAME, EAGER_RESUME_COUNT, HOST_BIND_ADDRESS, HOST_PORT,
  idxPaths, idxPathsFromRoot, hostUrl,
} from '../src/config.js';

describe('config', () => {
  it('roots all host state under ~/Library/Application Support/IDX', () => {
    const root = '/Users/me/Library/Application Support/IDX';
    expect(idxPaths('/Users/me')).toEqual({
      root,
      db: `${root}/idx.db`,
      lockfile: `${root}/host.json`,
      sandboxes: `${root}/sandboxes`,
      logs: `${root}/logs`,
    });
  });

  it('accepts an explicit root and strips trailing slashes', () => {
    expect(idxPathsFromRoot('/tmp/x/').sandboxes).toBe('/tmp/x/sandboxes');
  });

  it('pins identity, loopback binding, ephemeral port and N=8 eager resume', () => {
    expect(APP_ID).toBe('dev.emberyard.idx');
    expect(PRODUCT_NAME).toBe('IDX');
    expect(HOST_BIND_ADDRESS).toBe('127.0.0.1');
    expect(HOST_PORT).toBe(0);
    expect(EAGER_RESUME_COUNT).toBe(8);
  });

  it('builds an authenticated ws url', () => {
    expect(hostUrl(4100, 'a b')).toBe('ws://127.0.0.1:4100/?token=a%20b');
  });
});
