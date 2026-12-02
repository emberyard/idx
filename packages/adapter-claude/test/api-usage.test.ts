import { describe, expect, it } from 'vitest';
import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { apiUsageOf } from '../src/api-usage.js';

// IDX-1595: one assistant message's own usage, for the lasting ledger. Hand-written messages only.
const asst = (message: Record<string, unknown>, parent: string | null = null): SDKMessage => ({ type: 'assistant', message, parent_tool_use_id: parent, uuid: 'u', session_id: 's' }) as unknown as SDKMessage;

describe('apiUsageOf', () => {
  it('reads the four token kinds, the model and the id; a figure not carried is absent, a reported 0 is 0', () => {
    const u = apiUsageOf(asst({ id: 'msg_1', model: 'claude-opus-5-5', usage: { input_tokens: 5, output_tokens: 0, cache_creation_input_tokens: 100, cache_read_input_tokens: 900, cache_creation: { ephemeral_1h_input_tokens: 40 } } }));
    expect(u).toEqual({ messageId: 'msg_1', model: 'claude-opus-5-5', inputTokens: 5, outputTokens: 0, cacheWriteTokens: 100, cacheWrite1hTokens: 40, cacheReadTokens: 900 });
    const bare = apiUsageOf(asst({ id: 'msg_2', usage: {} }))!;
    expect(bare).toEqual({ messageId: 'msg_2' });
    expect('outputTokens' in bare).toBe(false);
  });

  it('a helper reply carries the tool call that started it', () => {
    expect(apiUsageOf(asst({ id: 'msg_3', model: 'm', usage: { output_tokens: 3 } }, 'toolu_7'))?.helperId).toBe('toolu_7');
    expect(apiUsageOf(asst({ id: 'msg_3', model: 'm', usage: { output_tokens: 3 } }))?.helperId).toBeUndefined();
  });

  it('a synthetic reply, a message with no id and a non-assistant message give nothing', () => {
    expect(apiUsageOf(asst({ id: 'msg_4', model: '<synthetic>', usage: { output_tokens: 0 } }))).toBeUndefined();
    expect(apiUsageOf(asst({ model: 'm', usage: {} }))).toBeUndefined();
    expect(apiUsageOf({ type: 'user', message: { content: 'x' }, parent_tool_use_id: null } as unknown as SDKMessage)).toBeUndefined();
  });
});
