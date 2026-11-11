import { describe, expect, it, vi } from 'vitest';
import { REACH } from '@idx/protocol/config';
import { HostPresence, type ReachNote } from '../src/phone/host-presence.js';

function make(now0 = Date.parse('2026-11-11T14:02:00')) {
  let now = now0;
  let on = false;
  const phones: ReachNote[] = [];
  const main: boolean[] = [];
  const p = new HostPresence({
    now: () => now,
    useAnywhere: () => on,
    broadcast: (n: ReachNote) => { phones.push(n); },
    tellMain: (v: boolean) => { main.push(v); },
  });
  return { p, phones, main, setNow: (n: number) => { now = n; }, setOn: (v: boolean) => { on = v; } };
}

describe('HostPresence (IDX-1185)', () => {
  it('suspend stamps offline since, resume clears it', () => {
    const t = make();
    t.p.note({ asleep: true });
    expect(t.p.snapshot()).toEqual({
      asleep: true,
      offlineSince: Date.parse('2026-11-11T14:02:00'),
      text: `${REACH.copy.wentToSleep}. ${REACH.copy.offlineSince('14:02')}`,
    });
    t.p.note({ asleep: true });
    expect(t.phones).toHaveLength(1);
    t.setNow(t.p.snapshot().offlineSince! + 60_000);
    t.p.note({ asleep: false });
    expect(t.p.snapshot()).toEqual({ asleep: false, offlineSince: null, text: null });
    expect(t.phones).toHaveLength(2);
  });

  it('publishes Use anywhere to main, off by default', () => {
    const t = make();
    t.p.publishSetting();
    t.setOn(true);
    t.p.publishSetting();
    t.setOn(false);
    t.p.publishSetting();
    expect(t.main).toEqual([false, true, false]);
  });

  it('a clock that is not 14:02 still uses HH:MM', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 0, 2, 9, 5, 0));
    const t = make(Date.now());
    t.p.note({ asleep: true });
    expect(t.p.snapshot().text).toContain(REACH.copy.offlineSince('09:05'));
    vi.useRealTimers();
  });
});
