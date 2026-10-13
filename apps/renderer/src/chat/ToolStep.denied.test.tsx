import { describe, expect, it } from 'vitest';
import { PERMISSION_ANSWER } from '#config';
import { deniedReason } from './ToolStep';

describe('a denied step reads as the user\'s own words (design review, 13 Oct)', () => {
  it('pulls the reason out of the deny message; a plain deny has none; other errors are left alone', () => {
    expect(deniedReason(`${PERMISSION_ANSWER.denyReasonPrefix}\nUse gamma instead of delta.`)).toBe('Use gamma instead of delta.');
    expect(deniedReason(PERMISSION_ANSWER.denyDefault)).toBe('');
    expect(deniedReason('ENOENT: no such file')).toBeNull();
  });
});
