import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { FakeTransport, until, type Fixture } from './fake-transport.js';
import { assistant, emit, init, replay, result } from './fixtures/builders.js';
import { makeDriver, startOpts } from './driver-harness.js';

// The real event, as captured in the 13 Oct parity probe (SDK 0.3.296).
const rateLimit = JSON.parse(readFileSync(new URL('./fixtures/probe-subagent-background.jsonl', import.meta.url), 'utf8')
  .split('\n').find((l) => l.includes('rate_limit_event'))!) as SDKMessage;

const turn = (): Fixture => ({ name: 'usage', sdkVersion: '0.3.296', steps: [
  { kind: 'awaitInput' }, emit(init()), emit(replay('hi')),
  emit(rateLimit),
  emit(assistant('msg_1', { type: 'text', text: 'Hello.' })), emit(result()),
  { kind: 'awaitInput' },
] });

describe('ClaudeDriver — IDX-78 account signals', () => {
  it('passes each rate_limit_event\'s info on as `usage` and reads accountInfo() once after start', async () => {
    const t = new FakeTransport(turn());
    const { driver, seen } = makeDriver(t);
    const usage: unknown[] = [];
    const accounts: Array<Record<string, unknown>> = [];
    driver.events.on('usage', (u) => usage.push(u));
    driver.events.on('account', (a) => accounts.push(a));
    await driver.start(startOpts);
    await until(() => accounts.length === 1, 'accountInfo');
    expect(accounts[0]).toMatchObject({ subscriptionType: 'Claude Max', email: 'me@example.com' });
    await driver.send({ text: 'hi' });
    await until(() => seen.statuses.some((s) => s.status === 'done'), 'turn done');
    expect(usage).toEqual([(rateLimit as unknown as { rate_limit_info: unknown }).rate_limit_info]);
    expect(t.last.accountInfoCalls).toBe(1);
    await driver.stop();
  });
});
