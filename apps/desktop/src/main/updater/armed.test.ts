import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dueSchedules, SCHEDULES } from '@idx/protocol/config-schedules';
import type { UpdateStatus } from '../../shared/bridge';
import { mayQuit } from '../quit-guard';
import { createArmedRestart } from './armed';

function setup() {
  const s = { status: { phase: 'ready', version: '2' } as UpdateStatus, busy: ['a chat (working)'] as string[] | null, inUse: false };
  const install = vi.fn(async () => {});
  const armed = createArmedRestart({
    status: () => s.status, canInstall: () => s.status.phase === 'ready', inUse: () => s.inUse, install,
    working: async () => { if (s.busy === null) throw new Error('no answer'); return s.busy; },
    changed: () => {}, log: () => {}, pollMs: 1000, retryMs: 5000,
  });
  return { s, install, armed };
}

describe('IDX-1958: "When they finish" is held in main', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });

  it('waits through work, a silent host, a newer download and typing, then installs once', async () => {
    const { s, install, armed } = setup();
    armed.set(true);
    await vi.advanceTimersByTimeAsync(3000);
    expect(armed.mark(s.status)).toMatchObject({ why: 'Waiting for a chat (working).' });
    s.busy = null;
    await vi.advanceTimersByTimeAsync(6000);
    expect(armed.mark(s.status)).toMatchObject({ why: 'Could not check what is running. Trying again.' });
    s.busy = [];
    s.status = { phase: 'downloading', version: '3', percent: 1 };
    await vi.advanceTimersByTimeAsync(6000);
    s.status = { phase: 'ready', version: '3' };
    s.inUse = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(install).not.toHaveBeenCalled();
    expect(armed.mark(s.status)).toMatchObject({ waiting: true });
    s.inUse = false;
    await vi.advanceTimersByTimeAsync(10_000);
    expect(install).toHaveBeenCalledTimes(1);
    expect(install).toHaveBeenCalledWith({ confirmed: true });
    expect(armed.mark(s.status)).not.toHaveProperty('waiting');
  });

  it('Cancel ends it', async () => {
    const { s, install, armed } = setup();
    armed.set(true);
    armed.set(false);
    s.busy = [];
    await vi.advanceTimersByTimeAsync(10_000);
    expect(install).not.toHaveBeenCalled();
  });

  it('a due schedule is one row in the quit question, with words of its own', async () => {
    const now = 1_000_000_000;
    const item = { paused: false, nextAt: now + 1000 };
    expect(dueSchedules([item, { ...item, paused: true }, { ...item, nextAt: now + SCHEDULES.awakeAheadMs + 1 }], now)).toEqual([item]);
    const ask = vi.fn(async () => false);
    expect(await mayQuit({ working: async () => [], due: async () => ['Evening note'], ask })).toBe(false);
    expect(ask).toHaveBeenCalledWith('A scheduled job is due soon.', expect.stringContaining('• Evening note (scheduled, due soon)'));
  });
});
