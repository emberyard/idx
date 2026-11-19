import { describe, expect, it } from 'vitest';
import { LABEL_PAD, LABEL_PAD_NESTED, ROW_NESTED, ROW_PAD, ROW_PAD_NESTED } from './geometry';

describe('IDX-1191: chats stay indented under their project', () => {
  it('moves a nested row one tree-indent to the right of the project row', () => {
    expect(ROW_NESTED).toBe('pl-(--spacing-tree-indent)');
    expect(ROW_PAD).toBe('pl-2');
    expect(ROW_PAD_NESTED).toBe('pl-[calc(var(--spacing-tree-indent)+--spacing(2))]');
    expect(ROW_PAD_NESTED).not.toBe(ROW_PAD);
    expect(LABEL_PAD_NESTED).toContain('--spacing-tree-indent');
    expect(LABEL_PAD_NESTED).not.toBe(LABEL_PAD);
  });
});
