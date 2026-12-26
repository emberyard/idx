import { describe, expect, it } from 'vitest';
import { BRAND_ICONS } from '../src/brand-icons.js';
import { PROVIDER_MARK, resolveProviderMark } from '../src/provider-marks.js';
import { PROVIDER_MARK_COPY } from '../src/config.js';

describe('provider marks (IDX-1674)', () => {
  it('every known provider id resolves to its own company mark', () => {
    const cases: Array<[string, string, string]> = [
      ['openai', 'OpenAI', 'openai'], ['anthropic', 'Anthropic', 'anthropic'], ['google', 'Google', 'google'], ['xai', 'xAI', 'xai'],
      ['mistral', 'Mistral AI', 'mistral'], ['deepseek', 'DeepSeek', 'dsh'], ['qwen', 'Qwen', 'qwen'], ['meta', 'Meta', 'meta'],
      ['moonshotai', 'Moonshot AI', 'kimi'], ['Amazon Bedrock', 'Amazon', 'amazon'], ['openrouter', 'OpenRouter', 'openrouter'],
      ['Hugging Face', 'Hugging Face', 'huggingface'], ['ollama', 'Ollama', 'ollama'], ['minimax', 'MiniMax', 'minimax'],
    ];
    for (const [provider, company, mark] of cases) expect(resolveProviderMark({ provider })).toEqual({ mark, company, known: true });
  });

  it('a model family says the company, even behind a gateway', () => {
    expect(resolveProviderMark({ model: 'gpt-5.5-mini' }).company).toBe('OpenAI');
    expect(resolveProviderMark({ model: 'openrouter/anthropic/claude-opus-5' }).company).toBe('Anthropic');
    expect(resolveProviderMark({ model: 'venice/deepseek-v4' }).company).toBe('DeepSeek');
    expect(resolveProviderMark({ model: 'moonshotai/kimi-k3' }).mark).toBe('kimi');
    expect(resolveProviderMark({ model: 'gemini-3-pro' }).mark).toBe('google');
    expect(resolveProviderMark({ model: 'x-ai/grok-5-fast' }).mark).toBe('xai');
    expect(resolveProviderMark({ model: 'qwen3-coder' }).mark).toBe('qwen');
    expect(resolveProviderMark({ model: 'llama-4-scout' }).mark).toBe('meta');
    expect(resolveProviderMark({ model: 'devstral-medium' }).mark).toBe('mistral');
  });

  it('a provider id is used when the model name says nothing', () => {
    expect(resolveProviderMark({ provider: 'mistral', model: 'big-one' }).company).toBe('Mistral AI');
  });

  it('unknown: the neutral mark and no company, never a guess', () => {
    for (const input of [{}, { provider: 'orbit', model: 'orbit/orb-1' }, { model: 'beam-free' }, { provider: '' }]) {
      expect(resolveProviderMark(input)).toEqual({ mark: 'generic', company: null, known: false });
    }
  });

  it('every table row points at a bundled mark and no two companies share an id', () => {
    const seen = new Set<string>();
    for (const d of PROVIDER_MARK) {
      expect(BRAND_ICONS[d.mark].paths[0]!.length).toBeGreaterThan(10);
      for (const p of d.providers) { expect(seen.has(p)).toBe(false); seen.add(p); }
    }
    expect(BRAND_ICONS.generic.source).toBe('idx');
  });

  it('the label is "Company · model"; an unknown company leaves the model alone', () => {
    expect(PROVIDER_MARK_COPY.label('OpenAI', 'GPT-5.5')).toBe('OpenAI · GPT-5.5');
    expect(PROVIDER_MARK_COPY.label(null, 'Orb 1')).toBe('Orb 1');
  });
});

describe('ticket 1857: a provider with a note in brackets still names its company', () => {
  it('"Ollama (local)" is Ollama for a model whose family nobody knows', async () => {
    const { resolveProviderMark } = await import('../src/provider-marks.js');
    expect(resolveProviderMark({ provider: 'Ollama (local)', model: 'lfm2.5-24b-a2b' })).toMatchObject({ company: 'Ollama', known: true });
    expect(resolveProviderMark({ provider: 'Self-hosted AWS (4x RTX PRO 6000)', model: 'deepseek-v4.1-flash' })).toMatchObject({ company: 'DeepSeek' });
  });
});
