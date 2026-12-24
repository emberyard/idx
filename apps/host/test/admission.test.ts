import { describe, expect, it } from 'vitest';
import { Admission } from '../src/proc/admission.js';
import type { Pressure } from '../src/proc/resource-budget.js';

/** ticket 1919: the one rule for agents the app starts by itself. */
describe('Admission', () => {
  const rig = (o: { slots?: number; pressure?: Pressure; busy?: string[] }, ...running: Array<Array<string | null>>) => {
    const a = new Admission({ slots: () => o.slots ?? 4, pressure: () => o.pressure ?? 'normal', busy: () => o.busy ?? [] });
    for (const r of running) a.add(() => r);
    return a.free();
  };

  it('counts every kind and everything else that is working, each chat once', () => {
    expect(rig({})).toBe(4);
    expect(rig({ busy: ['mine'] }, ['w1'], [null])).toBe(1); // a claimed start holds a place
    expect(rig({ busy: ['mine', 'w1'] }, ['w1'], ['w1', 'l1'])).toBe(1); // a run listed twice is one agent
    expect(rig({ busy: ['a', 'b', 'c', 'd'] }, ['w1'])).toBe(0);
  });

  it('one app-started agent may always run; critical pressure allows no second one', () => {
    expect(rig({ slots: 1, busy: ['a', 'b'] })).toBe(1);
    expect(rig({ pressure: 'critical' })).toBe(1);
    expect(rig({ pressure: 'critical' }, ['w1'])).toBe(0);
  });
});
