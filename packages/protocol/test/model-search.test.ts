import { describe, expect, it } from 'vitest';
import { MODEL_MATCH, foldModelKey, modelQueryRank } from '../src/model-search.js';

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

// IDX-1370: long local names. These are invented demo names, not a product list.
import { editDistance, modelMatchMarks, modelMatchTier, rankModels } from '../src/model-search.js';

const local = [
  { id: 'hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q5_K_M', name: 'hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q5_K_M', extra: 'Local Ollama' },
  { id: 'hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q4_K_M', name: 'hf.co/acme-labs/orchid-coder-32b-instruct-GGUF:Q4_K_M', extra: 'Local Ollama' },
  { id: 'lumen-chat:70b-instruct-q4_K_M', name: 'lumen-chat:70b-instruct-q4_K_M', extra: 'Local Ollama' },
  { id: 'lumen-chat:8b-instruct-q8_0', name: 'lumen-chat:8b-instruct-q8_0', extra: 'Local Ollama' },
  { id: 'sonnet', name: 'Sonnet 5.5', extra: 'Claude Personal' },
];
const find = (q: string) => rankModels(local, q, (r) => r).map((r) => r.id);

describe('IDX-1370 matcher: tiers, separators, typos', () => {
  it('orders exact > prefix > word start > substring > fuzzy > typo', () => {
    expect(modelMatchTier('sonnet', local[4]!)).toBe('exact');
    expect(modelMatchTier('lumen', local[2]!)).toBe('prefix');
    expect(modelMatchTier('orchid', local[0]!)).toBe('prefix'); // the name after the org path counts as a start
    expect(modelMatchTier('70b instruct', local[2]!)).toBe('word');
    expect(modelMatchTier('struct', local[2]!)).toBe('substring');
    expect(modelMatchTier('lmnct', local[2]!)).toBe('fuzzy');
    expect(modelMatchTier('lumne', local[2]!)).toBe('typo');
    expect(MODEL_MATCH.exact).toBeGreaterThan(MODEL_MATCH.prefix);
    expect(MODEL_MATCH.fuzzy).toBeGreaterThan(MODEL_MATCH.typo);
  });

  it('treats space, -, :, /, _ and . alike and ignores case', () => {
    expect(find('Q5 K M')[0]).toBe(local[0]!.id);
    expect(find('q5km')[0]).toBe(local[0]!.id);
    expect(find('lumen chat 70b')[0]).toBe(local[2]!.id);
    expect(find('LUMEN_CHAT:8B')[0]).toBe(local[3]!.id);
    expect(find('acme labs/orchid')).toHaveLength(2);
  });

  it('matches provider, agent and account text, and finds nothing for nonsense', () => {
    expect(find('ollama')).toHaveLength(4);
    expect(find('personal')).toEqual(['sonnet']);
    expect(find('zzzz')).toEqual([]);
  });

  it('tolerates one typo in a short word and two in a long one', () => {
    expect(editDistance('ocrhid', 'orchid')).toBe(1); // a swap is one edit
    expect(find('ocrhid')).toHaveLength(2);
    expect(find('instrcut')).toHaveLength(4);
    expect(find('snonet')).toEqual(['sonnet']);
  });

  it('lifts a pinned or recent row inside its tier only', () => {
    const order = rankModels(local, 'lumen', (r) => r, (r) => (r.id === local[3]!.id ? 2 : 0)).map((r) => r.id);
    expect(order[0]).toBe(local[3]!.id);
    const exactWins = rankModels(local, 'sonnet', (r) => r, (r) => (r.id === 'sonnet' ? 0 : 9)).map((r) => r.id);
    expect(exactWins[0]).toBe('sonnet');
  });

  it('marks the matched letters for a highlight, across separators', () => {
    const name = 'lumen-chat:70b-instruct-q4_K_M';
    expect(modelMatchMarks('q4km', name)).toEqual([[24, 2], [27, 1], [29, 1]]);
    expect(modelMatchMarks('chat 70b', name)).toEqual([[6, 4], [11, 3]]);
    expect(modelMatchMarks('LUMEN', name)).toEqual([[0, 5]]);
    expect(modelMatchMarks('ollama', name)).toEqual([]);
  });

  it('ranks 600 long names in a few milliseconds', () => {
    const many = Array.from({ length: 600 }, (_, i) => ({ id: `hf.co/org-${i % 40}/family-${i % 17}-model-${i}b-instruct-GGUF:Q${i % 8}_K_M`, name: `family ${i % 17} model ${i}b`, extra: 'Local Ollama' }));
    const t0 = performance.now();
    for (const q of ['family 3', 'q4km', 'modle', 'org-7/family']) rankModels(many, q, (r) => r);
    expect(performance.now() - t0).toBeLessThan(400);
  });
});

import { compactModelName } from '../src/model-search.js';
describe('IDX-1370 compactModelName', () => {
  it('drops the org path, then cuts the middle and keeps the tag', () => {
    expect(compactModelName('hf.co/acme-labs/orchid-coder-32b-GGUF:Q5_K_M', 40)).toBe('orchid-coder-32b-GGUF:Q5_K_M');
    const short = compactModelName('hf.co/acme-labs/orchid-coder-32b-instruct-abliterated-GGUF:Q5_K_M', 24);
    expect(short.length).toBe(24);
    expect(short.endsWith(':Q5_K_M')).toBe(true);
    expect(short.startsWith('orchid-')).toBe(true);
    expect(compactModelName('Sonnet 5.5', 24)).toBe('Sonnet 5.5');
    expect(compactModelName('lumen-chat-seventy-billion-instruct-preview', 20).endsWith('-preview')).toBe(true);
  });
});
