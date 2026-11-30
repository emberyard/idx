import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SMART_TITLES, type SmartTitleEngine } from '@idx/protocol/config';

/** One installed Ollama model, as far as Smart titles needs to know it. */
export interface LocalModelInfo { name: string; size?: number }

/**
 * IDX-1553: the chat models in an `/api/tags` body. The real shape (read 30 Nov 2026) is `{ models: [{ name, size, details, capabilities: ["completion", ...] }] }`;
 * an embedding model lists `embedding` and no `completion`. Anything else (no `models` array, a name that is not text) is no model at all.
 */
export function chatModelsOf(body: unknown): LocalModelInfo[] {
  const list = (body as { models?: unknown } | null)?.models;
  if (!Array.isArray(list)) return [];
  const out: LocalModelInfo[] = [];
  for (const m of list as Array<{ name?: unknown; size?: unknown; capabilities?: unknown }>) {
    if (!m || typeof m.name !== 'string' || m.name.length === 0) continue;
    if (/embed/i.test(m.name)) continue;
    const caps = Array.isArray(m.capabilities) ? m.capabilities.filter((c): c is string => typeof c === 'string') : null;
    if (caps && caps.includes('embedding') && !caps.includes('completion')) continue;
    out.push({ name: m.name, ...(typeof m.size === 'number' ? { size: m.size } : {}) });
  }
  return out;
}

/**
 * The model Smart titles asks: the one the person chose when it is installed, else the smallest installed chat model
 * (`SMART_TITLES.localPrefer` only breaks a tie between two of the same size). Null when there is none.
 */
export function pickLocalModel(models: readonly LocalModelInfo[], chosen?: string | null): string | null {
  if (chosen && models.some((m) => m.name === chosen)) return chosen;
  const liked = (n: string) => (SMART_TITLES.localPrefer.some((p) => n.toLowerCase().includes(p)) ? 0 : 1);
  const sorted = [...models].sort((a, b) => ((a.size ?? Infinity) === (b.size ?? Infinity) ? 0 : (a.size ?? Infinity) < (b.size ?? Infinity) ? -1 : 1) || liked(a.name) - liked(b.name) || a.name.localeCompare(b.name));
  return sorted[0]?.name ?? null;
}

/** The chat models Ollama has installed now. One GET to the loopback address; never a download. `reachable` false = Ollama did not answer. */
export async function localModels(): Promise<{ reachable: boolean; models: LocalModelInfo[] }> {
  const url = `${SMART_TITLES.ollamaBase}${SMART_TITLES.ollamaTagsPath}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SMART_TITLES.requestTimeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return { reachable: false, models: [] };
    return { reachable: true, models: chatModelsOf(await res.json()) };
  } catch {
    return { reachable: false, models: [] };
  } finally {
    clearTimeout(timer);
  }
}

/** Never downloads. Null when Ollama is absent or has no chat model. */
export async function localModel(chosen?: string | null): Promise<string | null> {
  return pickLocalModel((await localModels()).models, chosen);
}

export async function completeLocal(input: string, chosen?: string | null): Promise<string | null> {
  const model = await localModel(chosen);
  if (!model) return null;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SMART_TITLES.requestTimeoutMs);
  try {
    const res = await fetch(`${SMART_TITLES.ollamaBase}${SMART_TITLES.ollamaChatPath}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      signal: ctrl.signal,
      body: JSON.stringify({
        model,
        stream: false,
        messages: [{ role: 'user', content: input }],
        options: { num_predict: SMART_TITLES.outPredict },
      }),
    });
    if (!res.ok) return null;
    const body = await res.json() as { message?: { content?: string } };
    return typeof body.message?.content === 'string' ? body.message.content : null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Gemini Flash through the IDX worker script. The key stays in that process. */
export function completeGemini(input: string): Promise<string | null> {
  const script = join(homedir(), ...SMART_TITLES.geminiScript);
  return new Promise((resolve) => {
    const child = spawn(script, ['-p', input], {
      env: { ...process.env, [SMART_TITLES.geminiModelEnv]: SMART_TITLES.geminiModel },
      timeout: SMART_TITLES.requestTimeoutMs,
    });
    let out = '';
    child.stdout?.on('data', (c: Buffer) => { if (out.length < SMART_TITLES.maxInputChars) out += String(c); });
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code === 0 && out.trim() ? out : null));
  });
}

export async function completeFor(engine: SmartTitleEngine, input: string, chosenModel?: string | null): Promise<string | null> {
  if (engine === 'local') return completeLocal(input, chosenModel);
  if (engine === 'gemini') return completeGemini(input);
  return null;
}
