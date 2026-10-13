import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('IDX-78: a chat\'s CLI signals go to ITS account', () => {
  it('usage and accountInfo() from the driver are keyed by the chat\'s account; nothing is polled', async () => {
    const got: Array<[string, string, unknown]> = [];
    env = makeSessionEnv({ accountSignals: {
      usage: (id, info) => got.push(['usage', id, info]),
      account: (id, info) => got.push(['account', id, info]),
      models: (id, list) => got.push(['models', id, list.length]),
    } });
    const work = await env.profiles.create('claude-subscription', 'Work');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: work.id });
    const d = env.lastDriver();
    d.events.emit('usage', { status: 'allowed', rateLimitType: 'five_hour' });
    d.events.emit('account', { subscriptionType: 'Claude Pro' });
    expect(got.filter(([k]) => k !== 'models')).toEqual([
      ['usage', work.id, { status: 'allowed', rateLimitType: 'five_hour' }],
      ['account', work.id, { subscriptionType: 'Claude Pro' }],
    ]);
    expect(s.profileId).toBe(work.id);
  });
});
