import { describe, expect, it } from 'vitest';
import { errorMessage } from './useAsync';

describe('errorMessage (ticket 58)', () => {
  it("drops Electron's IPC wrapper so only the cause shows", () => {
    expect(errorMessage(new Error("Error invoking remote method 'idx:data:plan': Error: not an IDX path: /tmp/x"))).toBe('not an IDX path: /tmp/x');
    expect(errorMessage(new Error("Error invoking remote method 'idx:x': TypeError: bad"))).toBe('bad');
  });
  it('leaves other messages alone', () => {
    expect(errorMessage(new Error('Host is not running'))).toBe('Host is not running');
    expect(errorMessage('plain')).toBe('plain');
  });
});
