import { describe, expect, it } from 'vitest';
import { refusedDebugSwitch } from './debug-switches';

describe('IDX-1411: a packaged app refuses to open a debugger port', () => {
  const has = (...names: string[]) => (n: string) => names.includes(n);
  it('refuses remote debugging (port, pipe) and inspect in a packaged app', () => {
    expect(refusedDebugSwitch(true, has('remote-debugging-port'))).toBe('remote-debugging-port');
    expect(refusedDebugSwitch(true, has('remote-debugging-pipe'))).toBe('remote-debugging-pipe');
    expect(refusedDebugSwitch(true, has('inspect'))).toBe('inspect');
  });
  it('leaves a packaged app with no such switch, and the unpackaged dev app (live checks), alone', () => {
    expect(refusedDebugSwitch(true, has('use-mock-keychain', 'lang'))).toBeNull();
    expect(refusedDebugSwitch(false, has('remote-debugging-port', 'inspect'))).toBeNull();
  });
});
