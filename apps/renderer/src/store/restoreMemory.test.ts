import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { draftMemory, resetRestoreMemoryForTests } from './restoreMemory';

const origSet = Storage.prototype.setItem;

describe('draftMemory', () => {
  beforeEach(() => {
    localStorage.clear();
    resetRestoreMemoryForTests();
  });
  afterEach(() => {
    Storage.prototype.setItem = origSet;
  });

  it('keeps a draft that setItem could not write', () => {
    Storage.prototype.setItem = () => { throw new Error('full'); };
    draftMemory.set('s1', { text: 'keep me', attachments: [] }, true);
    expect(draftMemory.get('s1')?.text).toBe('keep me');
    resetRestoreMemoryForTests();
    expect(draftMemory.get('s1')).toBeNull();
  });
});
