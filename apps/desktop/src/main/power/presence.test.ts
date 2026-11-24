import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { PresenceReporter, type PresenceSample } from './presence';

function make() {
  const power = Object.assign(new EventEmitter(), { idleSec: 0, state: 'active' as 'active' | 'idle' | 'locked' | 'unknown', getSystemIdleTime() { return this.idleSec; }, getSystemIdleState() { return this.state; } });
  const sent: PresenceSample[] = [];
  let tick: (() => void) | null = null;
  let focused = true;
  const r = new PresenceReporter({
    power: power as never, appFocused: () => focused, send: async (p) => { sent.push(p); }, log: () => undefined,
    setInterval: (fn) => { tick = fn; return 1; }, clearInterval: () => { tick = null; },
  });
  r.start();
  return { r, power, sent, tick: () => tick?.(), setFocused: (v: boolean) => { focused = v; } };
}

describe('PresenceReporter (IDX-732)', () => {
  it('samples idle time in ms on every tick, and reports at once on lock, unlock, sleep and wake', () => {
    const m = make();
    m.power.idleSec = 42;
    m.tick();
    expect(m.sent.at(-1)).toEqual({ idleMs: 42_000, locked: false, asleep: false, appFocused: true });
    m.power.emit('lock-screen');
    expect(m.sent.at(-1)).toMatchObject({ locked: true });
    m.power.emit('unlock-screen');
    expect(m.sent.at(-1)).toMatchObject({ locked: false });
    m.power.emit('suspend');
    expect(m.sent.at(-1)).toMatchObject({ asleep: true });
    m.power.emit('resume');
    expect(m.sent.at(-1)).toMatchObject({ asleep: false });
    m.power.emit('user-did-resign-active'); // fast user switch: another user is in front
    expect(m.sent.at(-1)).toMatchObject({ locked: true });
    m.power.emit('user-did-become-active');
    expect(m.sent.at(-1)).toMatchObject({ locked: false });
  });

  it('a locked idle state is locked even if the event was missed; app focus is read each time; the override is for live checks only', () => {
    const m = make();
    m.power.state = 'locked';
    m.setFocused(false);
    expect(m.r.sample()).toMatchObject({ locked: true, appFocused: false });
    m.r.setOverride({ appFocused: true, idleMs: 0, locked: false });
    expect(m.sent.at(-1)).toMatchObject({ appFocused: true, idleMs: 0, locked: false });
    m.r.setOverride(null);
    expect(m.r.sample()).toMatchObject({ locked: true, appFocused: false });
    m.r.stop();
  });

  it('stop drops the power listeners and the tick (quit does not keep sampling)', () => {
    const m = make();
    const n = m.sent.length;
    m.r.stop();
    m.power.emit('lock-screen');
    m.tick();
    expect(m.sent.length).toBe(n);
    m.r.start();
    m.power.emit('lock-screen');
    expect(m.sent.length).toBe(n + 1);
  });
});
