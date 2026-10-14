import { afterEach, describe, expect, it } from 'vitest';
import type { Message } from '@idx/protocol/schemas';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-155: model and account per turn, the switch line, and usage split by the turn's model. Synthetic ids only. */
const usage = (extra: Record<string, unknown> = {}) => ({
  type: 'usage' as const, inputTokens: 100, outputTokens: 20, durationMs: 5, costUsd: 0.01, totalCostUsd: 0.01, totalTokens: 120, ...extra,
});
const turn = (id: string, sessionId: string, extra: Record<string, unknown> = {}) => ({ id, sessionId, role: 'system' as const, ts: 2, parts: [usage(extra)] });
const usageOf = (m: Message | undefined) => m?.parts.find((p) => p.type === 'usage');
const notices = (env: SessionEnv, id: string) =>
  env.sessions.messages(id).messages.flatMap((m) => m.parts).flatMap((p) => (p.type === 'notice' ? [p] : []));

describe('IDX-155 model and account per turn', () => {
  let env: SessionEnv;
  afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

  it('stamps the turn usage with its account, keeps the model the CLI reported, else fills the chat model', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'm-alias' });
    const d = env.lastDriver();
    d.events.emit('message', turn('turn:1', s.id, { model: 'model-x-1' }));
    d.events.emit('message', turn('turn:2', s.id));
    const stored = env.sessions.messages(s.id).messages;
    expect(usageOf(stored.find((m) => m.id === 'turn:1'))).toMatchObject({ model: 'model-x-1', profileId: s.profileId });
    expect(usageOf(stored.find((m) => m.id === 'turn:2'))).toMatchObject({ model: 'm-alias', profileId: s.profileId });
  });

  it('ticket 166: the turn keeps the REAL model and, beside it, what the chat asked for (an agent-picks alias too)', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'm-alias' });
    const auto = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'auto' });
    env.lastDriver().events.emit('message', turn('turn:r', auto.id, { model: 'real-model-3' }));
    expect(usageOf(env.sessions.messages(auto.id).messages.find((m) => m.id === 'turn:r'))).toMatchObject({ model: 'real-model-3', requestedModel: 'auto' });
    env.made[0]!.events.emit('message', turn('turn:q', s.id, { model: 'real-model-4' }));
    expect(usageOf(env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:q'))).toMatchObject({ model: 'real-model-4', requestedModel: 'm-alias' });
  });

  it('ticket 166: a Gemini chat shows the model its CLI really runs when the CLI did not take the chat\'s pick', async () => {
    env = makeSessionEnv({ gemini: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini', model: 'refused-model' });
    env.lastDriver().events.emit('init', { providerSessionId: 'g:1', model: 'auto', permissionMode: 'ask', claudeCodeVersion: '0', slashCommands: [], terminalSlashCommands: [], capabilities: [] });
    expect(env.sessions.get(s.id).model).toBe('auto');
    // a pick the CLI took stays
    const t = await env.sessions.create({ projectId: env.projectId, kind: 'gemini', model: 'taken-model' });
    env.lastDriver().events.emit('init', { providerSessionId: 'g:2', model: 'taken-model', permissionMode: 'ask', claudeCodeVersion: '0', slashCommands: [], terminalSlashCommands: [], capabilities: [] });
    expect(env.sessions.get(t.id).model).toBe('taken-model');
  });

  it('leaves the model out when the chat runs on the agent default and the CLI named none', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().events.emit('message', turn('turn:1', s.id));
    const u = usageOf(env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:1'));
    expect(u).toMatchObject({ profileId: s.profileId });
    expect(u).not.toHaveProperty('model');
  });

  it('adds a quiet "Switched to …" line on a real model change after the chat has turns, never before', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.models = [
      { value: 'default', displayName: 'Default', description: '', resolvedModel: 'model-b-2' },
      { value: 'alias-a', displayName: 'Alpha', description: '', resolvedModel: 'model-a-1' },
      { value: 'alias-b', displayName: 'Beta', description: '', resolvedModel: 'model-b-2' },
    ] as never;
    await env.sessions.setModel(s.id, 'alias-a'); // no turns yet: chat start, no line
    expect(notices(env, s.id)).toEqual([]);
    await env.sessions.send(s.id, { text: 'hi' });
    await env.sessions.setModel(s.id, 'alias-a'); // same model: no line
    expect(notices(env, s.id)).toEqual([]);
    await env.sessions.setModel(s.id, 'alias-b');
    const label = env.profiles.get(s.profileId).label;
    expect(notices(env, s.id)).toEqual([{ type: 'notice', kind: 'info', title: `Switched to Beta · ${label}` }]);
    await env.sessions.setModel(s.id, 'default'); // the agent default names what it resolves to today
    expect(notices(env, s.id).at(-1)?.title).toBe(`Switched to Beta · ${label}`);
    await env.sessions.setModel(s.id, 'model-unlisted-9'); // unknown id: kept as is
    expect(notices(env, s.id).at(-1)?.title).toBe(`Switched to model-unlisted-9 · ${label}`);
    expect(notices(env, s.id)).toHaveLength(3);
  });

  it('names the new account when the chat moves to another account', async () => {
    env = makeSessionEnv();
    const work = await env.profiles.create('claude-subscription', 'Work Max');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hi' });
    await env.sessions.setAccount(s.id, work.id);
    expect(notices(env, s.id).map((n) => n.title)).toEqual(['Switched to Auto · Work Max']);
    // The turn after the move records the new account.
    env.lastDriver().events.emit('message', turn('turn:after', s.id));
    expect(usageOf(env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:after'))).toMatchObject({ profileId: work.id });
  });

  it('splits tokens and cost by the model that answered the turn', async () => {
    const counts: Array<[string, number]> = [];
    env = makeSessionEnv({ metrics: { count: (k, n = 1) => { counts.push([k, n]); }, timing: () => undefined } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'm-alias' });
    const d = env.lastDriver();
    d.events.emit('message', turn('turn:1', s.id, { model: 'model-x-1' }));
    d.events.emit('message', turn('turn:2', s.id, { model: 'model-y-2' }));
    expect(counts).toContainEqual(['tokens.in.model-x-1', 100]);
    expect(counts).toContainEqual(['tokens.out.model-y-2', 20]);
    expect(counts).toContainEqual(['cost.model-y-2', 0.01]);
    expect(counts.map(([k]) => k)).not.toContain('tokens.in.m-alias');
  });
});
