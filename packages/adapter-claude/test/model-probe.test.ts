import type { ModelInfo } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { probeClaudeModels } from '../src/model-probe.js';
import type { QueryFn } from '../src/transport.js';
import { FakeTransport } from './fake-transport.js';

// Synthetic ids only: real model names never appear in IDX source.
const MODELS: ModelInfo[] = [
  { value: 'default', displayName: 'Default', description: 'CLI default' },
  { value: 'model-a', displayName: 'Model A', description: 'synthetic', resolvedModel: 'model-a-1', supportsAutoMode: true },
] as ModelInfo[];

describe('probeClaudeModels (model list before the first session)', () => {
  it('reads supportedModels() without sending a message, then closes the CLI', async () => {
    const t = new FakeTransport({ name: 'probe', sdkVersion: '0.3.296', models: MODELS, steps: [{ kind: 'awaitInput' }] });
    const list = await probeClaudeModels({ claudeExecutable: '/bin/claude', cwd: '/tmp', baseEnv: { HOME: '/h' }, clientApp: 'idx/test', timeoutMs: 1_000, query: t.query });
    expect(list).toEqual([
      { value: 'default', displayName: 'Default', description: 'CLI default', supportsAutoMode: false },
      { value: 'model-a', displayName: 'Model A', description: 'synthetic', supportsAutoMode: true, resolvedModel: 'model-a-1' },
    ]);
    const q = t.last;
    expect(q.inputs).toEqual([]);
    expect(q.closed).toBe(true);
    expect(q.options).toMatchObject({
      pathToClaudeCodeExecutable: '/bin/claude', cwd: '/tmp', persistSession: false, strictMcpConfig: true, mcpServers: {},
    });
    expect(q.options.env).toMatchObject({ HOME: '/h', CLAUDE_AGENT_SDK_CLIENT_APP: 'idx/test' });
  });

  it('rejects after the timeout and still closes the CLI', async () => {
    let closed = false;
    const query: QueryFn = () => ({
      [Symbol.asyncIterator]: async function* () { /* nothing */ },
      supportedModels: () => new Promise<ModelInfo[]>(() => {}),
      close: () => { closed = true; },
    }) as unknown as ReturnType<QueryFn>;
    await expect(probeClaudeModels({ claudeExecutable: '/bin/claude', cwd: '/tmp', baseEnv: {}, timeoutMs: 20, query })).rejects.toThrow(/timed out/);
    expect(closed).toBe(true);
  });

  it('a model list that fails after the timeout is not an unhandled rejection', async () => {
    const unhandled: unknown[] = [];
    const onUnhandled = (err: unknown): void => { unhandled.push(err); };
    process.on('unhandledRejection', onUnhandled);
    let rejectModels: (err: Error) => void = () => undefined;
    const query: QueryFn = () => ({
      [Symbol.asyncIterator]: async function* () { /* nothing */ },
      supportedModels: () => new Promise<ModelInfo[]>((_, reject) => { rejectModels = reject; }),
      close: () => undefined,
    }) as unknown as ReturnType<QueryFn>;
    try {
      await expect(probeClaudeModels({ claudeExecutable: '/bin/claude', cwd: '/tmp', baseEnv: {}, timeoutMs: 20, query })).rejects.toThrow(/timed out/);
      rejectModels(new Error('late model failure'));
      await new Promise((r) => setTimeout(r, 30));
      expect(unhandled).toEqual([]);
    } finally {
      process.off('unhandledRejection', onUnhandled);
    }
  });
});
