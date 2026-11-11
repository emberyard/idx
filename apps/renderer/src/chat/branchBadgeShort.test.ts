import { describe, expect, it } from 'vitest';
import { shortBranch } from './branchBadge';

describe('IDX-1183 (R2-03): a long branch is cut in the middle, never clipped at the end', () => {
  it('keeps both ends of a long name; a short one is left alone', () => {
    expect(shortBranch('feat/IDX-12-add-is-sorted-helper')).toBe('feat/IDX-12-ad\u2026ed-helper');
    expect(shortBranch('main')).toBe('main');
    expect(shortBranch('fix/IDX-9-typo')).toBe('fix/IDX-9-typo');
  });
  it('a long hex tail is still cut as before', () => {
    expect(shortBranch('idx/1b05a5dd503f')).toBe('idx/1b05\u2026503f');
  });
});
