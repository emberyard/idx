import { describe, expect, it } from 'vitest';
import { suggestedBranch } from '../src/git/ship-host.js';

describe('suggestedBranch', () => {
  it('strips the ticket key only when it is a whole token', () => {
    expect(suggestedBranch('IDX-1 fix', 'IDX-1', 40)).toBe('feat/IDX-1-fix');
    expect(suggestedBranch('IDX-10 fix login', 'IDX-1', 40)).toBe('feat/IDX-1-idx-10-fix-login');
    expect(suggestedBranch('IDX-12', 'IDX-1', 40)).toBe('feat/IDX-1-idx-12');
  });
});
