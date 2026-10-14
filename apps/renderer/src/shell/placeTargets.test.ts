import { describe, expect, it } from 'vitest';
import type { Project } from '../host/rpc';
import { placeTargets } from './placeMenu';

const p = (id: string): Project => ({ id, name: id.toUpperCase(), archived: false } as unknown as Project);

describe('placeTargets (ticket 165)', () => {
  const s = { windowId: 'w1', projects: { a: p('a'), b: p('b'), c: p('c') }, openByWindow: { w1: ['a'], w2: ['b'], w3: ['c'] }, windowLocks: { w3: true } };
  it('lists the other windows (locked ones flagged), never the one holding the project', () => {
    expect(placeTargets(s, 'a')).toMatchObject({ elsewhere: false, windows: [{ id: 'w2', locked: false }, { id: 'w3', locked: true }] });
    const t = placeTargets(s, 'b');
    expect(t.elsewhere).toBe(true);
    expect(t.windows.map((w) => w.id)).toEqual(['w3']);
  });
  it('a project open nowhere is offered every other window', () => {
    expect(placeTargets(s, 'z')).toMatchObject({ elsewhere: false });
    expect(placeTargets(s, 'z').windows.map((w) => w.id)).toEqual(['w2', 'w3']);
  });
});
