import { describe, expect, it, vi } from 'vitest';
import { REMINDERS } from '@idx/protocol/config-desktop';
import { createReminders } from './reminders';

function setup() {
  let t = 1_000_000; const timers = new Map<number, { fn: () => void; ms: number }>(); let id = 0;
  const notify = vi.fn(); const focusSession = vi.fn();
  const r = createReminders({ notify, focusSession, now: () => t,
    setTimer: (fn, ms) => { timers.set(++id, { fn, ms }); return id; }, clearTimer: (h) => { timers.delete(h as number); } });
  return { r, timers, notify, focusSession };
}
const rem = (o = {}) => ({ key: 'limit:a', at: 1_000_000 + 60_000, title: 'Back', body: 'reset', projectId: 'p1', sessionId: 's1', ...o });

describe('IDX-314 reminders (notify me when it resets)', () => {
  it('schedules one notification at the time, fires once, and a click opens the chat', () => {
    const { r, timers, notify, focusSession } = setup();
    expect(r.set(rem())).toBe(true);
    expect([...timers.values()][0]!.ms).toBe(60_000);
    [...timers.values()][0]!.fn();
    expect(notify).toHaveBeenCalledTimes(1);
    expect(notify.mock.calls[0]![0]).toEqual({ title: 'Back', body: 'reset' });
    notify.mock.calls[0]![1]();
    expect(focusSession).toHaveBeenCalledWith('p1', 's1');
    expect(r.count()).toBe(0);
  });
  it('the same key replaces the old timer; cancel removes it', () => {
    const { r, timers } = setup();
    r.set(rem()); r.set(rem({ at: 1_000_000 + 120_000 }));
    expect(timers.size).toBe(1);
    expect([...timers.values()][0]!.ms).toBe(120_000);
    r.cancel('limit:a');
    expect(timers.size).toBe(0);
  });
  it('refuses the past, the far future and too many', () => {
    const { r } = setup();
    expect(r.set(rem({ at: 1_000_000 - 1 }))).toBe(false);
    expect(r.set(rem({ at: 1_000_000 + REMINDERS.maxAheadMs + 1 }))).toBe(false);
    for (let i = 0; i < REMINDERS.maxPending; i++) expect(r.set(rem({ key: `k${i}` }))).toBe(true);
    expect(r.set(rem({ key: 'extra' }))).toBe(false);
  });
});
