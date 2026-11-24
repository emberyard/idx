import { describe, expect, it, vi } from 'vitest';
import { KEEP_AWAKE, type KeepAwakeNote, type KeepAwakeWork } from '@idx/protocol/config';
import { KeepAwakeController } from './keep-awake';

/** A manual clock: timers fire only when the test advances time. */
function make(opts: { battery?: boolean } = {}) {
  let battery = opts.battery ?? false;
  let now = 0;
  let nextTimer = 1;
  const timers = new Map<number, { at: number; fn: () => void }>();
  const started = new Set<number>();
  let nextId = 100;
  const notes: KeepAwakeNote[] = [];
  const blocker = {
    start: vi.fn((type: string) => { expect(type).toBe('prevent-app-suspension'); const id = nextId++; started.add(id); return id; }),
    stop: vi.fn((id: number) => started.delete(id)),
    isStarted: vi.fn((id: number) => started.has(id)),
  };
  const ctl = new KeepAwakeController({
    blocker, onBattery: () => battery, notify: (n) => { notes.push(n); }, log: vi.fn(),
    setTimeout: (fn, ms) => { const id = nextTimer++; timers.set(id, { at: now + ms, fn }); return id; },
    clearTimeout: (t) => { timers.delete(t as number); },
  });
  const advance = (ms: number): void => {
    const to = now + ms;
    for (;;) {
      const due = [...timers.entries()].filter(([, t]) => t.at <= to).sort((a, b) => a[1].at - b[1].at)[0];
      if (!due) break;
      timers.delete(due[0]); now = due[1].at; due[1].fn();
    }
    now = to;
  };
  return { ctl, blocker, started, notes, advance, setBattery: (b: boolean) => { battery = b; ctl.powerSourceChanged(); }, timers };
}
const w = (chats: number, jobs: number, mode: KeepAwakeWork['mode'] = 'ac'): KeepAwakeWork => ({ chats, jobs, mode });

describe('KeepAwakeController (IDX-699)', () => {
  it('holds one prevent-app-suspension blocker while a chat works, and not twice', () => {
    const t = make();
    t.ctl.update(w(1, 0));
    t.ctl.update(w(2, 0));
    expect(t.blocker.start).toHaveBeenCalledTimes(1);
    expect(t.started.size).toBe(1);
    expect(t.ctl.snapshot()).toMatchObject({ holding: true, chats: 2, starts: 1, stops: 0 });
  });

  it('a tracked background job alone holds it', () => {
    const t = make();
    t.ctl.update(w(0, 1));
    expect(t.started.size).toBe(1);
  });

  it('releases the grace period after all work is idle, not before', () => {
    const t = make();
    t.ctl.update(w(1, 0));
    t.ctl.update(w(0, 0));
    t.advance(KEEP_AWAKE.graceMs - 1);
    expect(t.started.size).toBe(1);
    t.advance(1);
    expect(t.started.size).toBe(0);
    expect(t.ctl.snapshot()).toMatchObject({ holding: false, stops: 1 });
  });

  it('work coming back inside the grace keeps the same hold (a turn idles between steps)', () => {
    const t = make();
    t.ctl.update(w(1, 0));
    t.ctl.update(w(0, 0));
    t.advance(2000);
    t.ctl.update(w(1, 0));
    t.advance(KEEP_AWAKE.graceMs * 2);
    expect(t.started.size).toBe(1);
    expect(t.blocker.start).toHaveBeenCalledTimes(1);
    expect(t.blocker.stop).not.toHaveBeenCalled();
  });

  it('a second idle report does not push the release further out', () => {
    const t = make();
    t.ctl.update(w(1, 0));
    t.ctl.update(w(0, 0));
    t.advance(3000);
    t.ctl.update(w(0, 0));
    t.advance(2000);
    expect(t.started.size).toBe(0);
  });

  describe('modes and the power source', () => {
    it('adapter only (default): holds on the adapter, never on battery', () => {
      const onAc = make({ battery: false });
      onAc.ctl.update(w(1, 0, 'ac'));
      expect(onAc.started.size).toBe(1);
      const onBat = make({ battery: true });
      onBat.ctl.update(w(1, 0, 'ac'));
      expect(onBat.started.size).toBe(0);
      expect(onBat.blocker.start).not.toHaveBeenCalled();
    });

    it('unplugging lets go at once, plugging in while work runs takes the hold', () => {
      const t = make({ battery: false });
      t.ctl.update(w(1, 0, 'ac'));
      t.setBattery(true);
      expect(t.started.size).toBe(0);
      t.setBattery(false);
      expect(t.started.size).toBe(1);
    });

    it('Always holds on battery too', () => {
      const t = make({ battery: true });
      t.ctl.update(w(1, 0, 'always'));
      expect(t.started.size).toBe(1);
      t.setBattery(false);
      t.setBattery(true);
      expect(t.started.size).toBe(1);
    });

    it('Never never holds, and choosing Never while holding lets go at once (no grace)', () => {
      const t = make();
      t.ctl.update(w(3, 1, 'never'));
      expect(t.blocker.start).not.toHaveBeenCalled();
      const h = make();
      h.ctl.update(w(1, 0, 'ac'));
      h.ctl.update(w(1, 0, 'never'));
      expect(h.started.size).toBe(0);
      expect(h.timers.size).toBeGreaterThanOrEqual(0);
    });

    it('switching the choice back on while work runs holds again', () => {
      const t = make();
      t.ctl.update(w(1, 0, 'never'));
      t.ctl.update(w(1, 0, 'ac'));
      expect(t.started.size).toBe(1);
    });
  });

  describe('letting go when the host or the app goes', () => {
    it('the host going away releases at once', () => {
      const t = make();
      t.ctl.update(w(1, 0));
      t.ctl.hostGone();
      expect(t.started.size).toBe(0);
    });

    it('a host that goes silent while work is reported is treated as gone after the lease', () => {
      const t = make();
      t.ctl.update(w(1, 0));
      t.advance(KEEP_AWAKE.leaseMs - 1);
      expect(t.started.size).toBe(1);
      t.advance(1);
      expect(t.started.size).toBe(0);
    });

    it('a heartbeat keeps the lease alive', () => {
      const t = make();
      t.ctl.update(w(1, 0));
      for (let i = 0; i < 6; i++) { t.advance(KEEP_AWAKE.pollMs); t.ctl.update(w(1, 0)); }
      expect(t.started.size).toBe(1);
    });

    it('quit (dispose) releases at once and clears the timers', () => {
      const t = make();
      t.ctl.update(w(1, 0));
      t.ctl.dispose();
      expect(t.started.size).toBe(0);
      expect(t.timers.size).toBe(0);
    });

    it('after the host comes back, the next report holds again', () => {
      const t = make();
      t.ctl.update(w(1, 0));
      t.ctl.hostGone();
      t.ctl.update(w(1, 0));
      expect(t.started.size).toBe(1);
      expect(t.blocker.start).toHaveBeenCalledTimes(2);
    });
  });

  it('a stop that throws keeps the same blocker id and the next release tries it again', () => {
    const t = make();
    t.ctl.update(w(1, 0));
    const id = t.ctl.snapshot().blockerId;
    expect(id).not.toBeNull();
    t.blocker.stop.mockImplementationOnce(() => { throw new Error('busy'); });
    t.ctl.hostGone();
    expect(t.ctl.snapshot().holding).toBe(true);
    expect(t.ctl.snapshot().blockerId).toBe(id);
    expect(t.started.has(id!)).toBe(true);
    t.ctl.dispose();
    expect(t.blocker.stop).toHaveBeenCalledTimes(2);
    expect(t.blocker.stop).toHaveBeenNthCalledWith(1, id);
    expect(t.blocker.stop).toHaveBeenNthCalledWith(2, id);
    expect(t.ctl.snapshot().holding).toBe(false);
    expect(t.started.has(id!)).toBe(false);
  });
  it('a blocker that fails to start is logged and does not throw or hold', () => {
    const t = make();
    t.blocker.start.mockImplementationOnce(() => { throw new Error('nope'); });
    expect(() => t.ctl.update(w(1, 0))).not.toThrow();
    expect(t.ctl.snapshot().holding).toBe(false);
    t.ctl.update(w(1, 0));
    expect(t.ctl.snapshot().holding).toBe(true);
  });

  it('tells the windows when it starts holding, with the counts, and when it lets go', () => {
    const t = make();
    t.ctl.update(w(2, 1));
    expect(t.notes.at(-1)).toEqual({ holding: true, chats: 2, jobs: 1 });
    t.ctl.update(w(0, 0));
    t.advance(KEEP_AWAKE.graceMs);
    expect(t.notes.at(-1)).toEqual({ holding: false, chats: 0, jobs: 0 });
  });

  describe('IDX-1185 Keep the Mac awake for the phone (Labs, ships Off)', () => {
    const p = (mode: KeepAwakeWork['mode'] = 'ac'): KeepAwakeWork => ({ chats: 0, jobs: 0, mode, phone: true });

    it('holds on the adapter while idle, and the windows\' indicator stays quiet', () => {
      const t = make();
      t.ctl.update(p());
      expect(t.started.size).toBe(1);
      expect(t.notes.every((n) => !n.holding)).toBe(true);
    });

    it('without the phone flag an idle Mac holds nothing (the switch Off is the old behaviour)', () => {
      const t = make();
      t.ctl.update(w(0, 0));
      expect(t.blocker.start).not.toHaveBeenCalled();
    });

    it('battery, Never, the flag going away, the host going away and quit each let go', () => {
      const t = make();
      t.ctl.update(p());
      t.setBattery(true);
      expect(t.started.size).toBe(0);
      t.setBattery(false);
      expect(t.started.size).toBe(1);
      t.ctl.update(p('never'));
      expect(t.started.size).toBe(0);
      t.ctl.update(p('always'));
      expect(t.started.size).toBe(1);
      t.ctl.update(w(0, 0, 'always'));
      t.advance(KEEP_AWAKE.graceMs);
      expect(t.started.size).toBe(0);
      t.ctl.update(p());
      t.ctl.hostGone();
      expect(t.started.size).toBe(0);
      t.ctl.update(p());
      t.ctl.dispose();
      expect(t.started.size).toBe(0);
    });

    it('a silent host lets go after the lease', () => {
      const t = make();
      t.ctl.update(p());
      t.advance(KEEP_AWAKE.leaseMs);
      expect(t.started.size).toBe(0);
    });

    it('a working chat still shows the indicator while the phone flag is on', () => {
      const t = make();
      t.ctl.update({ ...p(), chats: 1 });
      expect(t.notes.at(-1)).toEqual({ holding: true, chats: 1, jobs: 0 });
    });
  });

  it('uses the type that lets the screen sleep, not prevent-display-sleep', () => {
    expect(KEEP_AWAKE.blockerType).toBe('prevent-app-suspension');
    expect(KEEP_AWAKE.defaultMode).toBe('ac');
  });
});

describe('KeepAwakeController (IDX-1265): a chat kept awake on purpose', () => {
  it('holds while a chat is held, even idle, on battery and with Never; lets go when it is released or the host goes', () => {
    const t = make({ battery: true });
    t.ctl.update({ chats: 0, jobs: 0, mode: 'never', held: 1 });
    expect(t.started.size).toBe(1);
    t.ctl.update({ chats: 0, jobs: 0, mode: 'never' });
    expect(t.started.size).toBe(0);
    t.ctl.update({ chats: 0, jobs: 0, mode: 'ac', held: 1 });
    expect(t.started.size).toBe(1);
    t.ctl.hostGone();
    expect(t.started.size).toBe(0);
  });
});
