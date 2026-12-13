import { describe, expect, it } from 'vitest';
import { FakeTransport, until } from './fake-transport.js';
import { emit, init, result } from './fixtures/builders.js';
import { makeDriver, startOpts } from './driver-harness.js';
import type { Fixture } from './fake-transport.js';
import type { DriverMessage } from '@idx/protocol/driver';

const oneTurn = (): Fixture => ({ name: 'one-turn', sdkVersion: '0.3.296', steps: [{ kind: 'awaitInput' }, emit(init()), emit(result()), { kind: 'awaitInput' }] });

describe('ClaudeDriver context (IDX-357)', () => {
  it('reads the context before the text, while the chat shows only the text', async () => {
    const t = new FakeTransport(oneTurn());
    const { driver } = makeDriver(t);
    const shown: DriverMessage[] = [];
    driver.events.on('message', (m) => { if (m.role === 'user') shown.push(m); });
    await driver.start(startOpts);
    expect(driver.acceptsContext).toBe(true);
    await driver.send({ text: 'what failed?', context: '<system-reminder>\n$ npm test\n</system-reminder>' });
    await until(() => t.last.inputs.length === 1, 'turn consumed');
    expect(t.last.inputs[0]!.message.content).toBe('<system-reminder>\n$ npm test\n</system-reminder>\n\nwhat failed?');
    expect(shown[0]!.parts).toEqual([{ type: 'text', text: 'what failed?' }]);
    await driver.stop();
  });
  it('IDX-662: a slash command is sent alone, never behind the context, so the CLI runs it', async () => {
    const t = new FakeTransport(oneTurn());
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: '/compact', context: '<system-reminder>\nIDX timing\n</system-reminder>' });
    await until(() => t.last.inputs.length === 1, 'turn consumed');
    expect(t.last.inputs[0]!.message.content).toBe('/compact');
    await driver.stop();
  });
  it('without context the message is exactly the text', async () => {
    const t = new FakeTransport(oneTurn());
    const { driver } = makeDriver(t);
    await driver.start(startOpts);
    await driver.send({ text: 'plain' });
    await until(() => t.last.inputs.length === 1, 'turn consumed');
    expect(t.last.inputs[0]!.message.content).toBe('plain');
    await driver.stop();
  });
});

describe('ClaudeDriver Working rules (IDX-547)', () => {
  it('start options carry the pack into the SDK as the appended system prompt; nothing goes into the first message', async () => {
    const t = new FakeTransport(oneTurn());
    const { driver } = makeDriver(t);
    await driver.start({ ...startOpts, rulesAppend: 'IDX working rules: parallel' });
    expect(t.last.options.systemPrompt).toEqual({ type: 'preset', preset: 'claude_code', append: 'IDX working rules: parallel' });
    await driver.send({ text: 'hello' });
    await until(() => t.last.inputs.length === 1, 'turn consumed');
    expect(t.last.inputs[0]!.message.content).toBe('hello');
    await driver.stop();
  });
});
