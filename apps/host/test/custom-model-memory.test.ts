import { afterEach, describe, expect, it } from 'vitest';
import { accountCustomModels, isUnknownModelError } from '../src/accounts/account-env.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv | undefined;
afterEach(async () => { if (!env) return; await env.sessions.stopAll(); env.cleanup(); env = undefined; });

const until = async (cond: () => boolean): Promise<void> => {
  for (let i = 0; i < 200 && !cond(); i++) await new Promise((r) => setTimeout(r, 5));
};

describe('IDX-97: typed Gemini model ids are kept until Gemini rejects them', () => {
  it('isUnknownModelError: only a failure that names the id as unknown', () => {
    const id = 'my-model-x';
    expect(isUnknownModelError(`[404 Not Found] models/${id} is not found for API version v1beta`, id)).toBe(true);
    expect(isUnknownModelError(`Model ${id} is not supported for generateContent`, id)).toBe(true);
    expect(isUnknownModelError('[404 Not Found] models/other is not found', id)).toBe(false); // another id
    expect(isUnknownModelError(`Resource has been exhausted (quota) for ${id}`, id)).toBe(false);
    expect(isUnknownModelError('fetch failed', id)).toBe(false);
  });

  it('a rejected id leaves the account; others (and other failures) keep it', async () => {
    const e = makeSessionEnv();
    env = e;
    await e.profiles.update('gemini', { config: { models: 'my-model-x, keep-me' } });
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    e.deps.db.prepare("UPDATE sessions SET kind = 'gemini', profile_id = 'gemini', model = 'my-model-x' WHERE id = ?").run(s.id);
    const d = e.lastDriver();
    d.crash('Network error: fetch failed'); // not about the model: kept
    await new Promise((r) => setTimeout(r, 20));
    expect(accountCustomModels(e.profiles.get('gemini'))).toEqual(['my-model-x', 'keep-me']);
    d.crash('Internal error ([404 Not Found] models/my-model-x is not found for API version v1beta)');
    await until(() => accountCustomModels(e.profiles.get('gemini')).length === 1);
    expect(accountCustomModels(e.profiles.get('gemini'))).toEqual(['keep-me']);
  });
});
