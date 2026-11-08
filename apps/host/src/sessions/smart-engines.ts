import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { SMART_TITLES, type SmartTitleEngine } from '@idx/protocol/config';

/** A small instruct model already pulled. Never downloads. Null when Ollama is absent or empty. */
export async function localModel(): Promise<string | null> {
  const url = `${SMART_TITLES.ollamaBase}${SMART_TITLES.ollamaTagsPath}`;
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), SMART_TITLES.requestTimeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) return null;
    const body = await res.json() as { models?: Array<{ name?: string; size?: number }> };
    const models = (body.models ?? []).filter((m) => typeof m.name === 'string' && m.name.length > 0);
    const ranked = models.filter((m) => SMART_TITLES.localPrefer.some((p) => m.name!.toLowerCase().includes(p)));
    const pool = ranked.length > 0 ? ranked : [];
    pool.sort((a, b) => (a.size ?? 0) - (b.size ?? 0));
    return pool[0]?.name ?? null;
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

export async function completeLocal(input: string): Promise<string | null> {
  const model = await localModel();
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

export async function completeFor(engine: SmartTitleEngine, input: string): Promise<string | null> {
  if (engine === 'local') return completeLocal(input);
  if (engine === 'gemini') return completeGemini(input);
  return null;
}
