import { describe, expect, it } from 'vitest';
import { keepDefaultDir } from './keep-dir';

describe('IDX-108 keepDefaultDir', () => {
  it('starts in ~/code when it exists, else in home', () => {
    expect(keepDefaultDir('/Users/r', (p) => p === '/Users/r/code')).toBe('/Users/r/code');
    expect(keepDefaultDir('/Users/r', () => false)).toBe('/Users/r');
    expect(keepDefaultDir('/Users/r', (p) => { if (p.endsWith('/code')) throw Object.assign(new Error('EACCES'), { code: 'EACCES' }); return false; })).toBe('/Users/r');
  });
});
