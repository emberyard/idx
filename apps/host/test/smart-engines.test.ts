import { afterEach, describe, expect, it, vi } from 'vitest';
import { SMART_TITLES } from '@idx/protocol/config';
import { chatModelsOf, completeLocal, localModel, localModels, pickLocalModel } from '../src/sessions/smart-engines.js';

/** The shape `GET /api/tags` really returned on a Mac on 30 Nov 2026 (names, sizes and capabilities kept; digests dropped). */
const REAL_TAGS = {
  models: [
    { name: 'qwen3.8:27b', model: 'qwen3.8:27b', size: 18_174_721_847, details: { format: 'safetensors', runner: 'mlx' }, capabilities: ['completion', 'vision', 'tools', 'thinking'] },
    { name: 'hf.co/x/Qwen3.5-9B-GGUF:Q6_K', model: 'hf.co/x/Qwen3.5-9B-GGUF:Q6_K', size: 7_983_490_273, details: { family: 'qwen35' }, capabilities: ['tools', 'thinking', 'completion', 'vision'] },
    { name: 'hf.co/x/Qwen3.5-4B-GGUF:Q6_K', model: 'hf.co/x/Qwen3.5-4B-GGUF:Q6_K', size: 3_830_951_329, details: { family: 'qwen35' }, capabilities: ['tools', 'thinking', 'completion', 'vision'] },
    { name: 'nomic-text:latest', model: 'nomic-text:latest', size: 274_000_000, details: { family: 'nomic-bert' }, capabilities: ['embedding'] },
  ],
};

/** A fake Ollama: only a GET of the loopback tags address answers; any other address, method or chat body shape is refused loudly. */
function fakeOllama(tags: unknown = REAL_TAGS) {
  const calls: Array<{ url: string; method: string; body?: unknown }> = [];
  vi.stubGlobal('fetch', async (url: string, init?: { method?: string; body?: string }) => {
    const method = init?.method ?? 'GET';
    calls.push({ url, method, ...(init?.body ? { body: JSON.parse(init.body) } : {}) });
    if (url === `${SMART_TITLES.ollamaBase}${SMART_TITLES.ollamaTagsPath}` && method === 'GET') return { ok: true, json: async () => tags };
    if (url === `${SMART_TITLES.ollamaBase}${SMART_TITLES.ollamaChatPath}` && method === 'POST') {
      const b = JSON.parse(init!.body!) as { model?: unknown; messages?: unknown; stream?: unknown };
      if (typeof b.model !== 'string' || b.stream !== false || !Array.isArray(b.messages)) throw new Error('wrong chat body shape');
      return { ok: true, json: async () => ({ message: { content: 'ok' } }) };
    }
    throw new Error(`unexpected request ${method} ${url}`);
  });
  return calls;
}
afterEach(() => { vi.unstubAllGlobals(); });

describe('IDX-1553: Smart titles picks the local model without a stale name list', () => {
  it('Automatic = the smallest installed chat model, never an embedding model, whatever the names', () => {
    const models = chatModelsOf(REAL_TAGS);
    expect(models.map((m) => m.name)).not.toContain('nomic-text:latest');
    expect(pickLocalModel(models)).toBe('hf.co/x/Qwen3.5-4B-GGUF:Q6_K');
  });

  it('skips a model whose name says embed even with no capability list, and one that lists only embedding', () => {
    expect(chatModelsOf({ models: [{ name: 'nomic-embed-text:latest', size: 1 }, { name: 'bge:1', size: 2, capabilities: ['embedding'] }, { name: 'big:1', size: 9, capabilities: ['completion'] }] }).map((m) => m.name)).toEqual(['big:1']);
  });

  it('localPrefer only breaks a tie between equal sizes', () => {
    const models = [{ name: 'zzz:1', size: 100 }, { name: 'llama3.2:1b', size: 100 }, { name: 'tiny-new:1', size: 50 }];
    expect(pickLocalModel(models)).toBe('tiny-new:1');
    expect(pickLocalModel(models.slice(0, 2))).toBe('llama3.2:1b');
  });

  it('a chosen model wins when installed; a gone one falls back to Automatic', () => {
    const models = chatModelsOf(REAL_TAGS);
    expect(pickLocalModel(models, 'qwen3.8:27b')).toBe('qwen3.8:27b');
    expect(pickLocalModel(models, 'removed:1b')).toBe('hf.co/x/Qwen3.5-4B-GGUF:Q6_K');
  });

  it('a wrong shape or no chat model gives nothing', () => {
    expect(chatModelsOf({ models: 'x' })).toEqual([]);
    expect(chatModelsOf([{ name: 'a' }])).toEqual([]);
    expect(chatModelsOf({ models: [{ name: 7 }, null] })).toEqual([]);
    expect(pickLocalModel([])).toBeNull();
  });

  it('reads the real shape over the loopback address only (GET), and asks the chosen model', async () => {
    const calls = fakeOllama();
    expect(await localModel()).toBe('hf.co/x/Qwen3.5-4B-GGUF:Q6_K');
    expect((await localModels()).models).toHaveLength(3);
    expect(await completeLocal('hi', 'qwen3.8:27b')).toBe('ok');
    expect(calls.every((c) => c.url.startsWith('http://127.0.0.1:11434/'))).toBe(true);
    expect(calls.at(-1)).toMatchObject({ method: 'POST', body: { model: 'qwen3.8:27b' } });
  });

  it('Ollama not answering is reachable false, not an empty install', async () => {
    vi.stubGlobal('fetch', async () => { throw new Error('refused'); });
    expect(await localModels()).toEqual({ reachable: false, models: [] });
  });
});
