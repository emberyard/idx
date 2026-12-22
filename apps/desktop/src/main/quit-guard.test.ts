import { describe, expect, it, vi } from 'vitest';
import { QUIT_GUARD, UPDATE_RESTART_GUARD } from '@idx/protocol/config-desktop';
import { createBeforeQuit, createInstallConsent, mayQuit, noteQuitAnswer } from './quit-guard';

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

  it('IDX-1604: lists what will KEEP running (detached jobs) after what will stop; a failing list changes nothing; nothing to stop still quits without asking', async () => {
    const ask = vi.fn(async () => true);
    await mayQuit({ working: async () => ['Fix login'], keeps: async () => ['npm run dev (Alpha)', 'Overnight crawl'], ask });
    const detail = (ask.mock.calls[0] as unknown as [string, string])[1];
    expect(detail).toContain('• Fix login');
    expect(detail).toContain(QUIT_GUARD.keepsRunningHeader);
    expect(detail).toContain('• npm run dev (Alpha)');
    expect(detail.indexOf('• Fix login')).toBeLessThan(detail.indexOf(QUIT_GUARD.keepsRunningHeader));
    ask.mockClear();
    await mayQuit({ working: async () => ['Fix login'], keeps: async () => { throw new Error('down'); }, ask });
    expect((ask.mock.calls[0] as unknown as [string, string])[1]).not.toContain(QUIT_GUARD.keepsRunningHeader);
    ask.mockClear();
    expect(await mayQuit({ working: async () => [], keeps: async () => ['x'], ask })).toBe(true);
    expect(ask).not.toHaveBeenCalled();
    await mayQuit({ working: async () => ['a'], keeps: async () => ['1', '2', '3', '4', '5', '6', '7'], ask });
    expect((ask.mock.calls[0] as unknown as [string, string])[1]).toContain(QUIT_GUARD.keepsRunningMore(2));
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

describe('ticket 1863: before-quit after a confirmed Restart to update', () => {
  function quitting() {
    let now = 1_000;
    const consent = createInstallConsent(QUIT_GUARD.installConsentMs, () => now);
    const d = { shutdownDone: () => false, installConfirmed: consent.active, ask: vi.fn(async () => false), flush: vi.fn(), quit: vi.fn(), setQuitting: vi.fn(), shutdown: vi.fn(async () => undefined) };
    const handle = createBeforeQuit(d);
    const press = () => { const preventDefault = vi.fn(); handle({ preventDefault }); return preventDefault; };
    return { d, consent, press, later: (ms: number) => { now += ms; } };
  }
  it('does not ask again, and shuts the host down', () => {
    const q = quitting();
    q.consent.grant();
    q.press();
    expect(q.d.ask).not.toHaveBeenCalled();
    expect(q.d.shutdown).toHaveBeenCalledOnce();
  });
  it('an ordinary quit still asks; Cancel keeps the app open', async () => {
    const q = quitting();
    expect(q.press()).toHaveBeenCalled();
    await Promise.resolve(); await Promise.resolve(); await Promise.resolve();
    expect(q.d.ask).toHaveBeenCalledOnce();
    expect(q.d.shutdown).not.toHaveBeenCalled();
    expect(q.d.quit).not.toHaveBeenCalled();
  });
  it('the consent expires after about two minutes, and can be cleared', () => {
    const q = quitting();
    q.consent.grant();
    q.later(QUIT_GUARD.installConsentMs);
    q.press();
    expect(q.d.ask).toHaveBeenCalledOnce();
    q.consent.grant();
    q.consent.clear();
    expect(q.consent.active()).toBe(false);
  });
});
