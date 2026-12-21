import { afterEach, describe, expect, it } from 'vitest';
import { LIMIT_CARD } from '@idx/protocol/config';
import { waitFor } from './helpers.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const envs: SessionEnv[] = [];
afterEach(async () => { for (const e of envs.splice(0)) { await e.sessions.stopAll(); e.cleanup(); } });
const open = (): SessionEnv => { const e = makeSessionEnv({ autoReply: true, labs: { allows: () => true }, wireLimit: true, agents: ['opencode', 'gemini'] }); envs.push(e); return e; };
const limitNotices = (env: SessionEnv, id: string): number =>
  env.sessions.messages(id, { limit: 80 }).messages.flatMap((m) => m.parts).filter((p) => p.type === 'notice' && p.kind === 'limit').length;
const echoed = (env: SessionEnv, id: string): boolean =>
  env.sessions.messages(id, { limit: 80 }).messages.some((m) => m.role === 'assistant' && m.parts.some((p) => p.type === 'text' && p.text.includes('echo:')));

describe('IDX-1858: a limit verdict is the CLI failure, never the agent reply', () => {
  for (const text of ['Usage limit reached', 'Found it: quota exceeded, rate limit reached on the disk (429)']) {
    it(`a ${'opencode'} reply that says "${text.slice(0, 24)}" writes no limit notice`, async () => {
      const env = open();
      const s = await env.sessions.create({ projectId: env.projectId, kind: 'opencode' });
      await env.sessions.send(s.id, { text });
      await waitFor(() => echoed(env, s.id));
      expect(limitNotices(env, s.id)).toBe(0);
    });
  }

  it('Claude still writes its own refusal line as a limit notice', async () => {
    const env = open();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!limit claude' });
    await waitFor(() => limitNotices(env, s.id) > 0);
  });

  it("the CLI's own failure (Gemini quota code) still writes the notice", async () => {
    const env = open();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!limit gemini' });
    await waitFor(() => limitNotices(env, s.id) > 0);
  });

  it('OpenCode is billed per token: its rate-limit failure is not a plan-limit card', () => {
    expect(LIMIT_CARD.codes.opencode).toBeUndefined();
    expect(LIMIT_CARD.codes.gemini).toContain('quota');
  });
});
