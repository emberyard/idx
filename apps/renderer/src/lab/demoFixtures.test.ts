// IDX-1368 IDX-1390: the demo showcase fixtures are opt-in (localStorage idx.labDemo = 1) and the earlier exchange belongs to the chat it is given.
import { afterEach, describe, expect, it } from 'vitest';
import { demoPrelude, labDemo } from '../../lab/screen';

describe('lab demo fixtures', () => {
  afterEach(() => localStorage.removeItem('idx.labDemo'));
  it('stay off unless the capture turns them on', () => {
    expect(labDemo()).toBe(false);
    localStorage.setItem('idx.labDemo', '1');
    expect(labDemo()).toBe(true);
  });
  it('prelude is a user ask then an assistant reply, all in the given chat', () => {
    const rows = demoPrelude(1_000_000_000, 's9');
    expect(rows.map((m) => m.role)).toEqual(['user', 'assistant']);
    expect(rows.every((m) => m.sessionId === 's9')).toBe(true);
  });
});
