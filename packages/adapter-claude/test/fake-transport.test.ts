import type { SDKMessage, SDKUserMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { AsyncQueue } from '../src/async-queue.js';
import { FakeTransport } from './fake-transport.js';
import { emit, init, result } from './fixtures/builders.js';

const userMsg = (text: string): SDKUserMessage => ({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null });

describe('FakeTransport', () => {
  it('consumes input, replays emits, records options', async () => {
    const t = new FakeTransport({ name: 'basic', sdkVersion: '0.3.296', steps: [{ kind: 'awaitInput' }, emit(init()), emit(result()), { kind: 'end' }] });
    const input = new AsyncQueue<SDKUserMessage>();
    const q = t.query({ prompt: input, options: { cwd: '/tmp/x' } });
    input.push(userMsg('hi'));
    const seen: SDKMessage[] = [];
    for await (const m of q) seen.push(m);
    expect(seen.map((m) => m.type)).toEqual(['system', 'result']);
    expect(t.last.inputs).toHaveLength(1);
    expect(t.last.options.cwd).toBe('/tmp/x');
  });
  it('drives canUseTool and records the decision', async () => {
    const t = new FakeTransport({ name: 'perm', sdkVersion: '0.3.296', steps: [
      { kind: 'permission', toolName: 'Bash', input: { command: 'ls' }, options: { toolUseID: 'toolu_1', requestId: 'req_1' } },
      { kind: 'end' },
    ] });
    const q = t.query({ prompt: new AsyncQueue<SDKUserMessage>(), options: { canUseTool: async (_n, input) => ({ behavior: 'allow', updatedInput: input }) } });
    for await (const _m of q) { /* drain */ }
    expect(t.last.permissionResults).toEqual([{ behavior: 'allow', updatedInput: { command: 'ls' } }]);
  });
  it('throws on crash', async () => {
    const t = new FakeTransport({ name: 'crash', sdkVersion: '0.3.296', steps: [{ kind: 'crash', error: 'boom' }] });
    const q = t.query({ prompt: new AsyncQueue<SDKUserMessage>(), options: {} });
    await expect((async () => { for await (const _m of q) { /* drain */ } })()).rejects.toThrow('boom');
  });
  it('initializationResult reflects fixture models/commands or initError', async () => {
    const ok = new FakeTransport({ name: 'ok', sdkVersion: '0.3.296', models: [{ value: 'default', displayName: 'Default', description: 'd' }], steps: [] });
    const r = await ok.query({ prompt: new AsyncQueue<SDKUserMessage>(), options: {} }).initializationResult();
    expect(r.models.map((m) => m.value)).toEqual(['default']);
    const bad = new FakeTransport({ name: 'bad', sdkVersion: '0.3.296', initError: 'spawn ENOENT', steps: [] });
    await expect(bad.query({ prompt: new AsyncQueue<SDKUserMessage>(), options: {} }).initializationResult()).rejects.toThrow('spawn ENOENT');
  });
});
