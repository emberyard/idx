import { describe, expect, it } from 'vitest';
import { makeSession } from '../test/fixtures';
import { appMasterIdOf, masterIdOf } from './masterId';

describe('IDX-1572 master index', () => {
  const sessions = {
    a: makeSession({ id: 'a', projectId: 'p1', role: 'master', createdAt: 1 }),
    b: makeSession({ id: 'b', projectId: 'p1', role: 'master', createdAt: 5 }),
    c: makeSession({ id: 'c', projectId: 'p1', role: 'master', createdAt: 9, archived: true }),
    d: makeSession({ id: 'd', projectId: 'p2', role: 'master', createdAt: 2 }),
    e: makeSession({ id: 'e', projectId: 'p1', role: 'master', masterScope: 'all', createdAt: 3 }),
    f: makeSession({ id: 'f', projectId: 'p1', role: 'master', masterScope: 'all', createdAt: 4 }),
    g: makeSession({ id: 'g', projectId: 'p1', createdAt: 99 }),
  };
  it('the newest master that is not archived, per project and for the app', () => {
    expect(masterIdOf(sessions, 'p1')).toBe('b');
    expect(masterIdOf(sessions, 'p2')).toBe('d');
    expect(masterIdOf(sessions, 'p3')).toBeNull();
    expect(appMasterIdOf(sessions)).toBe('f');
    expect(appMasterIdOf({})).toBeNull();
  });
  it('a new sessions object is read again (nothing is cached across changes)', () => {
    const next = { ...sessions, z: makeSession({ id: 'z', projectId: 'p1', role: 'master', createdAt: 50 }) };
    expect(masterIdOf(next, 'p1')).toBe('z');
    expect(masterIdOf(sessions, 'p1')).toBe('b');
  });
});
