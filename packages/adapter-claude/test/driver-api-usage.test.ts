import { describe, expect, it } from 'vitest';
import type { ApiUsage } from '@idx/protocol/driver';
import { FakeTransport, until, type Fixture } from './fake-transport.js';
import { assistant, emit, init, replay, result } from './fixtures/builders.js';
import { makeDriver, startOpts } from './driver-harness.js';

// IDX-1595: every reply's own usage reaches the host as `apiUsage` (main thread and helper), once per streamed line.
describe('ClaudeDriver apiUsage', () => {
  it('emits each assistant message with its usage, a helper reply with the starting tool call, and a streamed message again with the same id', async () => {
    const withUsage = (id: string, usage: Record<string, unknown>, parent: string | null = null) => {
      const m = assistant(id, { type: 'text', text: 'x' }, { parent_tool_use_id: parent });
      (m.message as unknown as { usage: unknown }).usage = usage;
      return m;
    };
    const fixture: Fixture = { name: 'api-usage', sdkVersion: '0.3.296', steps: [
      { kind: 'awaitInput' }, emit(init()), emit(replay('go')),
      emit(withUsage('msg_main', { input_tokens: 4, output_tokens: 1, cache_read_input_tokens: 900 })),
      emit(withUsage('msg_main', { input_tokens: 4, output_tokens: 77, cache_read_input_tokens: 900 })),
      emit(withUsage('msg_help', { input_tokens: 2, output_tokens: 9 }, 'toolu_agent1')),
      emit(result()), { kind: 'awaitInput' },
    ] };
    const t = new FakeTransport(fixture);
    const { driver, seen } = makeDriver(t);
    const got: ApiUsage[] = [];
    driver.events.on('apiUsage', (u) => got.push(u));
    await driver.start(startOpts);
    await driver.send({ text: 'go' });
    await until(() => seen.statuses.some((s) => s.status === 'done'), 'turn done');
    expect(got.map((u) => [u.messageId, u.outputTokens, u.helperId])).toEqual([['msg_main', 1, undefined], ['msg_main', 77, undefined], ['msg_help', 9, 'toolu_agent1']]);
    expect(got[0]).toMatchObject({ model: 'fixture-model', inputTokens: 4, cacheReadTokens: 900 });
    await driver.stop();
  });
});
