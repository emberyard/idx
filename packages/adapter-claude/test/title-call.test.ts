import { describe, expect, it } from 'vitest';
import { claudeTitleCall } from '../src/title-call.js';
import type { QueryFn } from '../src/transport.js';

/** IDX-1763: the small tool-less title call. A scripted query stands in for the SDK: no CLI, no network. */
function fake(messages: unknown[], opts: { hang?: boolean } = {}) {
  const seen: { options?: Record<string, unknown>; closed: boolean; inputs: unknown[] } = { closed: false, inputs: [] };
  const query: QueryFn = ({ prompt, options }) => {
    seen.options = options as unknown as Record<string, unknown>;
    void (async () => { for await (const m of prompt) seen.inputs.push(m); })();
    return {
      [Symbol.asyncIterator]: async function* () {
        if (opts.hang) await new Promise(() => undefined);
        for (const m of messages) yield m;
      },
      close: () => { seen.closed = true; },
    } as unknown as ReturnType<QueryFn>;
  };
  return { query, seen };
}
const base = { claudeExecutable: '/bin/claude', cwd: '/tmp/scratch', baseEnv: { HOME: '/h' }, model: 'haiku', system: 'sys', prompt: 'p', maxChars: 50, timeoutMs: 200 };

describe('claudeTitleCall', () => {
  it('asks one tool-less, settings-free, unsaved turn on the model alias and returns the answer', async () => {
    const f = fake([{ type: 'assistant', message: { content: [{ type: 'text', text: 'partial' }] } }, { type: 'result', subtype: 'success', result: '{"title":"x"}' }]);
    expect(await claudeTitleCall({ ...base, query: f.query })).toBe('{"title":"x"}');
    expect(f.seen.options).toMatchObject({ model: 'haiku', tools: [], allowedTools: [], maxTurns: 1, settingSources: [], persistSession: false, strictMcpConfig: true, mcpServers: {}, cwd: '/tmp/scratch', systemPrompt: 'sys' });
    expect(f.seen.closed).toBe(true);
    expect(f.seen.inputs).toHaveLength(1);
  });

  it('cuts the answer to the cap', async () => {
    const f = fake([{ type: 'result', subtype: 'success', result: 'x'.repeat(500) }]);
    expect(await claudeTitleCall({ ...base, query: f.query })).toHaveLength(50);
  });

  it('rejects on an error result and on the timeout, and closes the CLI both times', async () => {
    const e = fake([{ type: 'result', subtype: 'error_during_execution' }]);
    await expect(claudeTitleCall({ ...base, query: e.query })).rejects.toThrow(/ended/);
    expect(e.seen.closed).toBe(true);
    const h = fake([], { hang: true });
    await expect(claudeTitleCall({ ...base, timeoutMs: 20, query: h.query })).rejects.toThrow(/timed out/);
    expect(h.seen.closed).toBe(true);
  });
});
