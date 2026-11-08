import { describe, expect, it } from 'vitest';
import { foldModelKey, modelQueryRank } from '../src/model-search.js';

const catalogue = [
  ...Array.from({ length: 50 }, (_, i) => ({ id: `openai/gpt-4o-mini-${i}`, name: `GPT mini ${i}`, extra: 'openai cloud' })),
  ...Array.from({ length: 30 }, (_, i) => ({ id: `openrouter/anthropic/claude-sonnet-${i}`, name: `Sonnet ${i}`, extra: 'anthropic' })),
  ...Array.from({ length: 25 }, (_, i) => ({ id: `qwen3-coder:${i}b`, name: `Qwen coder ${i}`, extra: 'ollama local' })),
  { id: 'deepseek-v3', name: 'DeepSeek', extra: 'deepseek' },
  { id: 'gpt-4o', name: 'GPT-4o', extra: 'openai' },
  { id: 'claude-sonnet-4', name: 'Claude Sonnet', extra: 'anthropic' },
  { id: 'vendor/other/llama', name: 'Llama', extra: '' },
];

const hits = (q: string) => catalogue
  .map((row) => ({ row, rank: modelQueryRank(q, row) }))
  .filter((h): h is { row: typeof catalogue[number]; rank: number } => h.rank !== null)
  .sort((a, b) => b.rank - a.rank)
  .map((h) => h.row.id);

describe('model id search', () => {
  it('folds punctuation', () => {
    expect(foldModelKey('OpenRouter/Anthropic/Claude-Sonnet')).toBe(foldModelKey('openrouter anthropic claude sonnet'));
  });

  it('ranks exact id above prefix, word, then subsequence', () => {
    const order = hits('gpt-4o');
    expect(order[0]).toBe('gpt-4o');
    expect(order).toContain('openai/gpt-4o-mini-0');
    expect(order.indexOf('gpt-4o')).toBeLessThan(order.indexOf('openai/gpt-4o-mini-0'));
  });

  it('finds a provider path and a local id despite punctuation', () => {
    expect(hits('openrouter/anthropic')[0]).toMatch(/^openrouter\/anthropic\//);
    expect(hits('qwen3 coder')[0]).toMatch(/^qwen3-coder/);
    expect(hits('QWEN3CODER')).toContain('qwen3-coder:0b');
    expect(hits('deepseek-v')).toEqual(['deepseek-v3']);
    expect(hits('claude sonnet')[0]).toBe('claude-sonnet-4');
  });

  it('keeps a 100-id catalogue filter cheap and honest', () => {
    expect(catalogue.length).toBeGreaterThan(100);
    expect(hits('no-such-model')).toEqual([]);
    expect(hits('').length).toBe(catalogue.length);
  });
});
