import { EventEmitter } from 'node:events';
import { describe, expect, it } from 'vitest';
import { KEEP_AWAKE } from '@idx/protocol/config';
import { KeepAwakeController } from './keep-awake';
import { bindSleepNotice } from './reach';

/** Fake Electron powerSaveBlocker + powerMonitor. */
function harness() {
  const power = new EventEmitter();
  let battery = false;
  const started = new Set<number>();
  let nextId = 1;
  const asleep: boolean[] = [];
  const blocker = {
    start: (type: string) => { if (type !== 'prevent-app-suspension') throw new Error(type); const id = nextId++; started.add(id); return id; },
    stop: (id: number) => started.delete(id),
    isStarted: (id: number) => started.has(id),
  };
  const ctl = new KeepAwakeController({
    blocker, onBattery: () => battery, notify: () => {}, log: () => {},
    setTimeout: () => 0, clearTimeout: () => {},
  });
  bindSleepNotice(power, (a) => { asleep.push(a); });
  return {
    ctl, started, asleep, power,
    battery: (b: boolean) => { battery = b; ctl.powerSourceChanged(); },
  };
}

describe('IDX-1185 reachability (fake power API)', () => {
  it('on, off, adapter, battery, and quit', () => {
    const h = harness();
    expect(KEEP_AWAKE.blockerType).toBe('prevent-app-suspension');
    h.ctl.setUseAnywhere(false);
    expect(h.started.size).toBe(0);
    h.ctl.setUseAnywhere(true);
    expect(h.started.size).toBe(1);
    h.battery(true);
    expect(h.started.size).toBe(0);
    h.battery(false);
    expect(h.started.size).toBe(1);
    h.ctl.setUseAnywhere(false);
    expect(h.started.size).toBe(0);
    h.ctl.setUseAnywhere(true);
    h.ctl.dispose();
    expect(h.started.size).toBe(0);
  });

  it('suspend then resume is noticed, in order', () => {
    const h = harness();
    h.power.emit('suspend');
    h.power.emit('resume');
    expect(h.asleep).toEqual([true, false]);
  });

  it('the blocker type is prevent-app-suspension', () => {
    const h = harness();
    h.ctl.setUseAnywhere(true);
    expect(h.ctl.snapshot().blockerId).not.toBeNull();
  });
});
