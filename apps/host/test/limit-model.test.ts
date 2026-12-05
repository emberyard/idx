import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { LIMIT_REACHED } from '@idx/protocol/config';
import type { LimitStep } from '@idx/protocol/config-limit-continue';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const envs: SessionEnv[] = [];
afterEach(async () => {
  for (const e of envs.splice(0)) {
    await e.sessions.stopAll();
    try { e.cleanup(); } catch { rmSync(e.root, { recursive: true, force: true }); }
  }
});

const notices = (env: SessionEnv, id: string) => env.sessions.messages(id, { limit: 80 }).messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'notice' ? [p] : [])));

describe('ticket 1661: a cap on one model', () => {
  it('writes a limit notice that names the model, and never moves the chat to another account by itself', async () => {
    const box: { steps: LimitStep[] } = { steps: [] };
    const env = makeSessionEnv({ autoReply: true, labs: { allows: () => true }, wireLimit: true, limitSettings: () => ({ limitContinueMode: 'auto', limitFallbackByProject: { [env.projectId]: box.steps } }) });
    envs.push(env);
    const work = await env.profiles.create('claude-subscription', 'Work');
    box.steps = [{ kind: 'account', profileId: work.id }];
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!limit claude fable soon' });
    await env.limitContinue!.flush();
    const limit = notices(env, s.id).find((p) => p.kind === 'limit');
    expect(limit).toMatchObject({ title: LIMIT_REACHED.copy.modelTitle('Fable', null), limitStatus: 'rejected' });
    expect(typeof limit?.resetsAt).toBe('number');
    // the account's other models work: the chat stays on its account and waits for the reset instead
    expect(env.sessions.get(s.id).profileId).toBe('personal');
    expect(env.limitResume!.list()[0]).toMatchObject({ sessionId: s.id, state: 'waiting' });
  });
});
