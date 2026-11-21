import { describe, expect, it } from 'vitest';
import { PERMISSION_MODE_IDS } from '@idx/protocol/config';
import { addedAcpHarness } from './added.js';

describe('added ACP harness', () => {
  it('answers accept-edits as edits and every other mode as none', () => {
    const h = addedAcpHarness({ label: 'Cline', args: ['cline@1'], env: { A: '1' } });
    expect(h.kind).toBe('acp');
    expect(h.modes.via).toBe('none');
    expect(h.models.from).toBe('auto');
    for (const id of PERMISSION_MODE_IDS) {
      expect(h.modes.idxAnswers[id], id).toBe(id === 'accept-edits' ? 'edits' : 'none');
    }
    const ctx = { mode: 'ask' as const };
    expect(h.env?.(ctx)).toEqual({ A: '1' });
    expect(h.args(ctx)).toEqual(['cline@1']);
  });

  it('keeps tokens from usage_update and a prompt usage block, and ignores anything else', () => {
    const h = addedAcpHarness({ label: 'Probe', args: [], env: {} });
    expect(h.usage?.fromUpdate?.({ sessionUpdate: 'usage_update', used: 12, size: 100, cost: { amount: 0.02, currency: 'USD' } } as never)).toEqual({
      contextTokens: 12, contextWindow: 100, costUsd: 0.02,
    });
    expect(h.usage?.fromUpdate?.({ sessionUpdate: 'plan' } as never)).toBeUndefined();
    expect(h.usage?.fromUpdate?.({ sessionUpdate: 'usage_update', used: '12' } as never)).toBeUndefined();
    expect(h.usage?.fromPrompt?.({ usage: { inputTokens: 3, outputTokens: 4 } } as never)).toEqual({
      inputTokens: 3, outputTokens: 4, cacheReadTokens: undefined, reasoningTokens: undefined,
    });
    expect(h.usage?.fromPrompt?.({ stopReason: 'end_turn' } as never)).toBeUndefined();
  });
});
