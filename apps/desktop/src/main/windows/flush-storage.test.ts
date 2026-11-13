import { describe, expect, it, vi } from 'vitest';
import { flushRendererStorage } from './flush-storage';

describe('flushRendererStorage', () => {
  it('asks the default session to write localStorage before quit', () => {
    const flushStorageData = vi.fn();
    flushRendererStorage({ defaultSession: { flushStorageData } });
    expect(flushStorageData).toHaveBeenCalledOnce();
  });
  it('a session that is already gone does not throw', () => {
    expect(() => flushRendererStorage({ defaultSession: { flushStorageData: () => { throw new Error('gone'); } } })).not.toThrow();
  });
});
