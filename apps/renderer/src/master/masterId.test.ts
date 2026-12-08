import { describe, expect, it } from 'vitest';
import { makeSession } from '../test/fixtures';
import { appMasterIdOf, masterIdOf } from './masterId';

// IDX-1676: the lookup is built once per `sessions` object; the answers must be the ones the old walk gave.
const m = (id: string, projectId: string, createdAt: number, extra: Record<string, unknown> = {}) => makeSession({ id, projectId, createdAt, role: 'master', ...extra } as never);
describe('master chat lookup', () => {
  it('newest non-archived master per project; the first in store order wins a tie; app-level masters are separate', () => {
    const sessions = {
      a: m('a', 'p1', 10), b: m('b', 'p1', 20), c: m('c', 'p1', 20), d: m('d', 'p1', 30, { archived: true }), e: m('e', 'p2', 5),
      app1: m('app1', 'p1', 7, { masterScope: 'all' }), app2: m('app2', 'p9', 9, { masterScope: 'all' }), plain: makeSession({ id: 'plain', projectId: 'p3', createdAt: 99 }),
    };
    expect(masterIdOf(sessions, 'p1')).toBe('b');
    expect(masterIdOf(sessions, 'p2')).toBe('e');
    expect(masterIdOf(sessions, 'p3')).toBeNull();
    expect(appMasterIdOf(sessions)).toBe('app2');
    expect(appMasterIdOf({})).toBeNull();
  });
  it('a new sessions object is read again (the store replaces it on every change)', () => {
    const one = { a: m('a', 'p1', 10) };
    expect(masterIdOf(one, 'p1')).toBe('a');
    expect(masterIdOf({ ...one, b: m('b', 'p1', 11) }, 'p1')).toBe('b');
  });
});
