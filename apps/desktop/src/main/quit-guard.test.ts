import { describe, expect, it, vi } from 'vitest';
import { UPDATE_RESTART_GUARD } from '@idx/protocol/config-desktop';
import { mayQuit, noteQuitAnswer } from './quit-guard';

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
    expect(message).toBe('2 chats are working or waiting for you.');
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

  it('a failing or silent host is never read as "nothing running": the user is asked "could not check" (ticket 385)', async () => {
    const ask = vi.fn(async () => false);
    expect(await mayQuit({ working: async () => { throw new Error('closed'); }, ask })).toBe(false);
    expect(await mayQuit({ working: () => new Promise(() => {}), ask, timeoutMs: 10 })).toBe(false);
    expect(ask).toHaveBeenCalledTimes(2);
    expect((ask.mock.calls[1] as unknown as [string, string])[0]).toMatch(/could not check/i);
    ask.mockResolvedValue(true);
    expect(await mayQuit({ working: () => new Promise(() => {}), ask, timeoutMs: 10 })).toBe(true);
  });

  it('a host that is not running at all quits without asking', async () => {
    const ask = vi.fn(async () => false);
    expect(await mayQuit({ working: async () => { throw new Error('host not connected'); }, hostDown: () => true, ask })).toBe(true);
    expect(ask).not.toHaveBeenCalled();
  });

  it('a slow but answering host still gets its say within the timeout', async () => {
    const ask = vi.fn(async () => false);
    expect(await mayQuit({ working: () => new Promise((r) => { setTimeout(() => r(['Approve rm (waiting for you)']), 20); }), ask, timeoutMs: 500 })).toBe(false);
    expect((ask.mock.calls[0] as unknown as [string, string])[1]).toContain('• Approve rm (waiting for you)');
  });
});

describe('noteQuitAnswer', () => {
  it('clears the ask when the question rejects, and does not treat that as a yes', async () => {
    let asking = true;
    let quit = false;
    noteQuitAnswer(Promise.reject(new Error('dialog closed')), (ok) => {
      asking = false;
      if (ok) quit = true;
    });
    await vi.waitFor(() => { expect(asking).toBe(false); });
    expect(quit).toBe(false);
  });

  it('quits only when the answer is yes', async () => {
    let quit = false;
    noteQuitAnswer(Promise.resolve(true), (ok) => { if (ok) quit = true; });
    await vi.waitFor(() => { expect(quit).toBe(true); });
    quit = false;
    noteQuitAnswer(Promise.resolve(false), (ok) => { if (ok) quit = true; });
    await new Promise((r) => setTimeout(r, 0));
    expect(quit).toBe(false);
  });
});

describe('mayQuit before "Restart to Update" (IDX-48)', () => {
  it('reuses the same guard with restart wording', async () => {
    const ask = vi.fn(async () => true);
    await mayQuit({ working: async () => ['Fix login'], ask, detail: UPDATE_RESTART_GUARD.detail });
    const [message, detail] = ask.mock.calls[0] as unknown as [string, string];
    expect(message).toBe('A chat is working or waiting for you.');
    expect(detail).toContain('• Fix login');
    expect(detail).toContain(UPDATE_RESTART_GUARD.detail);
    expect(detail).not.toContain('Quitting');
  });
});
