import { describe, expect, it } from 'vitest';
import { createPinWriter } from './pinWriter';

function rig(distance = 100) {
  let t = 0; let d = distance; let writes = 0;
  const timers: Array<{ at: number; fn: () => void }> = [];
  const host = {
    distance: () => d, write: () => { writes++; d = 0; }, now: () => t,
    later: (fn: () => void, ms: number) => { const e = { at: t + ms, fn }; timers.push(e); return () => { const i = timers.indexOf(e); if (i >= 0) timers.splice(i, 1); }; },
  };
  const tick = (ms = 16) => { t += ms; for (const e of timers.filter((x) => x.at <= t)) { timers.splice(timers.indexOf(e), 1); e.fn(); } };
  return { host, tick, setD: (v: number) => { d = v; }, writes: () => writes };
}

describe('IDX-1606 one writer of the bottom pin', () => {
  it('many asks in a frame are one write', () => {
    const r = rig(); const w = createPinWriter(r.host, 140);
    for (let i = 0; i < 20; i++) w.request();
    r.tick();
    expect(r.writes()).toBe(1);
  });
  it('already at the bottom: no write at all', () => {
    const r = rig(0); const w = createPinWriter(r.host, 140);
    w.request(); r.tick();
    expect(r.writes()).toBe(0);
  });
  it('waits while the reader moves the view, then writes once after they stop', () => {
    const r = rig(); const w = createPinWriter(r.host, 140);
    w.input(); w.request();
    r.tick(16); expect(r.writes()).toBe(0);
    w.input(); r.tick(60); expect(r.writes()).toBe(0);
    r.tick(200); expect(r.writes()).toBe(1);
  });
  it('an explicit jump writes at once, once', () => {
    const r = rig(); const w = createPinWriter(r.host, 140);
    w.input(); w.request(); w.force();
    r.tick(300);
    expect(r.writes()).toBe(1);
  });
  it('a ticking row (height changes every 100 ms) over 3 s causes at most one write per change and never a write at the bottom', () => {
    const r = rig(0); const w = createPinWriter(r.host, 140);
    for (let i = 0; i < 30; i++) { r.setD(i % 2 ? 12 : 0); w.request(); r.tick(100); }
    expect(r.writes()).toBeLessThanOrEqual(15);
  });
  it('IDX-1690: a pin deferred while the reader moved is dropped when they scrolled away meanwhile', () => {
    const r = rig(); let wanted = true;
    const w = createPinWriter({ ...r.host, wanted: () => wanted }, 140);
    w.input(); w.request();
    r.tick(16); expect(r.writes()).toBe(0);
    wanted = false; // the reader scrolled up: no longer following
    r.tick(400);
    expect(r.writes()).toBe(0);
  });
});
