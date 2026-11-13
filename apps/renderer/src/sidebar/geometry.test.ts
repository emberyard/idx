import { describe, expect, it } from 'vitest';
import { LABEL_PAD, LABEL_PAD_NESTED, ROW_NESTED, ROW_PAD, ROW_PAD_NESTED } from './geometry';

describe('IDX-1191: nested sidebar rows share one left edge', () => {
  it('drops the nested row indent', () => {
    expect(ROW_NESTED).toBe('');
    expect(ROW_NESTED).not.toContain('tree-indent');
  });
  it('keeps the un-nested row pad and label pad on nested rows', () => {
    expect(ROW_PAD).toBe('pl-2');
    expect(ROW_PAD_NESTED).toBe(ROW_PAD);
    expect(LABEL_PAD_NESTED).toBe(LABEL_PAD);
  });
});
