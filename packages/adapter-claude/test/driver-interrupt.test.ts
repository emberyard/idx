import { describe, expect, it } from 'vitest';
import { FakeTransport, until } from './fake-transport.js';
import { interruptible } from './fixtures/scenarios.js';
import { makeDriver, startOpts } from './driver-harness.js';

describe('ClaudeDriver interrupt', () => {
  it('interrupt ends the turn idle and calls the SDK', async () => {
    const t = new FakeTransport(interruptible());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'run it' });
    await until(() => seen.messages.some((m) => m.id === 'msg_1'), 'tool_use');
    await driver.interrupt();
    await until(() => driver.status === 'idle', 'idle');
    expect(t.last.calls.map((c) => c.method)).toContain('interrupt');
    expect(seen.messages.find((m) => m.role === 'system')?.parts).toEqual([{ type: 'worked', durationMs: 0, toolCount: 1 }]);
    await driver.stop();
  });
  it('interrupt is a no-op when idle', async () => {
    const t = new FakeTransport(interruptible());
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    await driver.interrupt();
    expect(t.last.calls).toEqual([]);
    await driver.stop();
  });
  it('redirect interrupts the running turn, then sends', async () => {
    const t = new FakeTransport(interruptible());
    const { driver, seen } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'run it' });
    await until(() => seen.messages.some((m) => m.id === 'msg_1'), 'tool_use');
    await driver.send({ text: 'stop, do this instead', redirect: true });
    await until(() => driver.status === 'done', 'done');
    expect(t.last.calls.map((c) => c.method).filter((m) => m !== 'getContextUsage')).toEqual(['interrupt']);
    expect(t.last.inputs).toHaveLength(2);
    expect(seen.messages.some((m) => m.id === 'msg_2')).toBe(true);
    await driver.stop();
  });
});
