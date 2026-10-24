import { describe, expect, it } from 'vitest';
import { FakeTransport, type Fixture } from './fake-transport.js';
import { makeDriver, startOpts } from './driver-harness.js';

const full = () => ({
  categories: [
    { name: 'System prompt', tokens: 3000, kind: 'used' }, { name: 'Messages', tokens: 7000, kind: 'used' }, { name: 'Free space', tokens: 190000, kind: 'free' },
  ],
  totalTokens: 10000, maxTokens: 200000, rawMaxTokens: 200000, percentage: 5,
});
const idle = (extra: Partial<Fixture> = {}): Fixture => ({ name: 'ctx', sdkVersion: '0.3.296', steps: [{ kind: 'awaitGate' }], ...extra });

describe('IDX-537: ClaudeDriver.contextMap', () => {
  it('asks the live CLI for the FULL detail (once, when called) and maps the categories', async () => {
    const t = new FakeTransport(idle({ contextFull: full() }));
    const { driver } = makeDriver(t);
    expect(await driver.contextMap()).toBeNull(); // no process yet: nothing is started to answer
    await driver.start(startOpts);
    const m = await driver.contextMap();
    expect(m).toMatchObject({ cli: 'claude', level: 'breakdown', usedTokens: 10000, maxTokens: 200000 });
    expect(m!.slices.map((s) => [s.key, s.tokens])).toEqual([['system', 3000], ['messages', 7000], ['free', 190000]]);
    expect(t.last.calls.filter((c) => c.method === 'getContextUsage').map((c) => c.args)).toEqual([[{ detail: 'full' }]]);
    await driver.stop();
  });
  it('a CLI that answers with a category lacking its kind is refused by the fake like the SDK would; the error reaches the caller', async () => {
    const bad = { ...full(), categories: [{ name: 'Messages', tokens: 1 }] };
    const t = new FakeTransport(idle({ contextFull: bad as never }));
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    await expect(driver.contextMap()).rejects.toThrow(/no valid kind/);
    await driver.stop();
  });
  it('the fake rejects a detail the SDK does not have', async () => {
    const t = new FakeTransport(idle({ contextFull: full() }));
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    await expect(t.last.getContextUsage({ detail: 'everything' as never })).rejects.toThrow(/unknown detail/);
    await driver.stop();
  });
});
