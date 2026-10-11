import { describe, expect, it, vi } from 'vitest';
import { mayQuit } from './quit-guard';

describe('mayQuit (IDX-41)', () => {
  it('quits without asking when nothing is working', async () => {
    const ask = vi.fn(async () => false);
    expect(await mayQuit({ working: async () => [], ask })).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('asks when chats are working, listing them, and follows the answer', async () => {
    const ask = vi.fn(async () => false);
    expect(await mayQuit({ working: async () => ['Fix login', 'Ship DMG'], ask })).toBe(false);
    expect(ask).toHaveBeenCalledOnce();
    const [message, detail] = ask.mock.calls[0] as unknown as [string, string];
    expect(message).toBe('2 chats are still working.');
    expect(detail).toContain('• Fix login');
    expect(detail).toContain('• Ship DMG');
    ask.mockResolvedValue(true);
    expect(await mayQuit({ working: async () => ['Fix login'], ask })).toBe(true);
  });

  it('caps the list and counts the rest', async () => {
    const ask = vi.fn(async () => true);
    await mayQuit({ working: async () => ['a', 'b', 'c', 'd', 'e', 'f', 'g'], ask });
    expect((ask.mock.calls[0] as unknown as [string, string])[1]).toContain('and 2 more');
  });

  it('a failing or silent host never blocks quitting', async () => {
    const ask = vi.fn(async () => false);
    expect(await mayQuit({ working: async () => { throw new Error('closed'); }, ask })).toBe(true);
    expect(await mayQuit({ working: () => new Promise(() => {}), ask, timeoutMs: 10 })).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });
});
