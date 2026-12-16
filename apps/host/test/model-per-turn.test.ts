import { afterEach, describe, expect, it } from 'vitest';
import { CROSS_ORG_NOTE, MODELS } from '@idx/protocol/config';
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

  it('ticket 187: model changes between messages write ONE net "Switched to …" line with the next message, none when it ends where it began', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.models = [
      { value: 'default', displayName: 'Default', description: '', resolvedModel: 'model-b-2' },
      { value: 'alias-a', displayName: 'Alpha', description: '', resolvedModel: 'model-a-1' },
      { value: 'alias-b', displayName: 'Beta', description: '', resolvedModel: 'model-b-2' },
    ] as never;
    await env.sessions.setModel(s.id, 'alias-a'); // no turns yet: chat start
    await env.sessions.send(s.id, { text: 'hi' }); // first message: no line
    d.events.emit('message', turn('turn:1', s.id, { model: 'model-a-1' }));
    expect(notices(env, s.id)).toEqual([]);
    // three quick changes, ending where they began: nothing to say
    await env.sessions.setModel(s.id, 'alias-b');
    await env.sessions.setModel(s.id, 'default');
    await env.sessions.setModel(s.id, 'alias-a');
    await env.sessions.send(s.id, { text: 'again' });
    expect(notices(env, s.id)).toEqual([]);
    d.events.emit('message', turn('turn:2', s.id, { model: 'model-a-1' }));
    // three quick changes ending somewhere else: one line, at the next message, naming where it ended
    await env.sessions.setModel(s.id, 'alias-b');
    await env.sessions.setModel(s.id, 'default');
    await env.sessions.setModel(s.id, 'alias-b');
    expect(notices(env, s.id)).toEqual([]); // nothing yet
    const label = env.profiles.get(s.profileId).label;
    await env.sessions.send(s.id, { text: 'third' });
    // ticket 1380: the line also keeps the model ids (to, and what the last reply ran on), so replies can be named from it later.
    expect(notices(env, s.id)).toEqual([{ type: 'notice', kind: 'info', title: `Model changed to Beta · ${label}`, switchedModel: 'alias-b', switchedFrom: 'model-a-1' }]);
    await env.sessions.send(s.id, { text: 'queued while it works' }); // still one line
    expect(notices(env, s.id)).toHaveLength(1);
  });

  it('names the new account at the next message when the chat moved to another account', async () => {
    env = makeSessionEnv();
    const work = await env.profiles.create('claude-subscription', 'Work Max');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hi' });
    env.lastDriver().events.emit('message', turn('turn:1', s.id, { model: 'model-a-1' }));
    await env.sessions.setAccount(s.id, work.id);
    expect(notices(env, s.id)).toEqual([]);
    await env.sessions.send(s.id, { text: 'next' });
    expect(notices(env, s.id).map((n) => n.title)).toEqual([MODELS.switched.title(MODELS.autoLabel, 'Work Max'), CROSS_ORG_NOTE.title]);
    // The turn after the move records the new account.
    env.lastDriver().events.emit('message', turn('turn:after', s.id));
    expect(usageOf(env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:after'))).toMatchObject({ profileId: work.id });
  });

  it('IDX-1736: only the resume after the person moved the chat to another account asks the CLI to allow the account switch', async () => {
    env = makeSessionEnv();
    const work = await env.profiles.create('claude-subscription', 'Work Max');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hi' });
    env.lastDriver().events.emit('message', turn('turn:1', s.id, { model: 'model-a-1' }));
    // A plain stop and resume on the same account: no flag.
    await (env.sessions as unknown as { stop(id: string): Promise<void> }).stop(s.id);
    await env.sessions.resume(s.id);
    const resumes = () => env.made.flatMap((d) => d.calls).filter((c) => c.method === 'resume').map((c) => c.args[0] as { allowAccountSwitch?: boolean });
    expect(resumes().at(-1)?.allowAccountSwitch).toBeUndefined();
    await env.sessions.setAccount(s.id, work.id);
    expect(resumes().at(-1)?.allowAccountSwitch).toBe(true);
    // A start of a brand-new chat never carries it.
    const fresh = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(fresh.id, { text: 'hi' });
    const starts = env.made.flatMap((d) => d.calls).filter((c) => c.method === 'start').map((c) => c.args[0] as { allowAccountSwitch?: boolean });
    expect(starts.every((o) => o.allowAccountSwitch === undefined)).toBe(true);
  });

  it('IDX-1660: a Claude to Claude account move writes one calm note and one ledger mark; the same account or a second send adds none', async () => {
    const events: Array<[string, string]> = [];
    env = makeSessionEnv({ usage: { recordTurn: () => undefined, recordEvent: (kind: string, feature: string) => { events.push([kind, feature]); } } as never });
    const work = await env.profiles.create('claude-subscription', 'Work Max');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hi' });
    env.lastDriver().events.emit('message', turn('turn:1', s.id, { model: 'model-a-1' }));
    await env.sessions.send(s.id, { text: 'same account' });
    expect(notices(env, s.id).filter((n) => n.title === CROSS_ORG_NOTE.title)).toHaveLength(0);
    await env.sessions.setAccount(s.id, work.id);
    await env.sessions.send(s.id, { text: 'next' });
    const note = notices(env, s.id).filter((n) => n.title === CROSS_ORG_NOTE.title);
    expect(note).toHaveLength(1);
    expect(note[0]).toMatchObject({ kind: 'info', tone: 'info' });
    expect(events.filter(([k, f]) => k === 'switch' && f === CROSS_ORG_NOTE.ledgerFeature)).toHaveLength(1);
    await env.sessions.send(s.id, { text: 'again' });
    expect(notices(env, s.id).filter((n) => n.title === CROSS_ORG_NOTE.title)).toHaveLength(1);
  });

  it('ticket 1380: a turn is stamped with the model it was SENT with, not one picked while it ran or after', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'model-a' });
    await env.sessions.setChatOptions(s.id, { effort: 'low' });
    const d = env.lastDriver();
    d.events.emit('status', { status: 'working' });
    await env.sessions.setModel(s.id, 'model-b'); // picked while the turn runs
    await env.sessions.setChatOptions(s.id, { effort: 'high' });
    d.events.emit('message', { id: 'turn:1', sessionId: s.id, role: 'system' as const, ts: 2, parts: [{ type: 'worked' as const, durationMs: 5, toolCount: 1 }, usage()] });
    const stored = env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:1');
    expect(usageOf(stored)).toMatchObject({ model: 'model-a', requestedModel: 'model-a', effort: 'low' });
    expect(stored?.parts.find((p) => p.type === 'worked')).toMatchObject({ model: 'model-a' });
    d.events.emit('status', { status: 'idle' });
    // the next turn starts on the new pick
    d.events.emit('status', { status: 'working' });
    d.events.emit('message', turn('turn:2', s.id));
    expect(usageOf(env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:2'))).toMatchObject({ model: 'model-b' });
  });

  it('ticket 1380: the Worked record of a turn with no usage (Cursor reports none) names the model; the agent\'s report wins when there is one', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'model-a' });
    const d = env.lastDriver();
    d.events.emit('status', { status: 'working' });
    d.events.emit('message', { id: 'turn:w', sessionId: s.id, role: 'system' as const, ts: 2, parts: [{ type: 'worked' as const, durationMs: 5, toolCount: 0 }] });
    expect(env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:w')?.parts[0]).toMatchObject({ type: 'worked', model: 'model-a' });
    d.events.emit('message', { id: 'turn:r', sessionId: s.id, role: 'system' as const, ts: 3, parts: [{ type: 'worked' as const, durationMs: 5, toolCount: 0 }, usage({ model: 'answered-model' })] });
    expect(env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:r')?.parts[0]).toMatchObject({ type: 'worked', model: 'answered-model' });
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

describe('ticket 1671: the model the person picked is the model the next send runs on', () => {
  let env: SessionEnv;
  afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

  it('a pick on a chat whose CLI is not running (after a stop or a compaction restart) is what the resumed CLI is started with', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'fable' });
    await env.sessions.send(s.id, { text: 'hello' });
    await env.sessions.stopAll();
    await env.sessions.setModel(s.id, 'opus');
    await env.sessions.send(s.id, { text: 'continue' });
    expect(env.lastDriver().started).toMatchObject({ model: 'opus' });
    expect(env.sessions.get(s.id).model).toBe('opus');
  });

  it('a pick on a running CLI is handed to it, and the next reply is stamped with the picked model as requested', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'fable' });
    await env.sessions.send(s.id, { text: 'hello' });
    await env.sessions.setModel(s.id, 'opus');
    expect(env.lastDriver().calls.some((c) => c.method === 'setModel')).toBe(true);
    const d = env.lastDriver();
    d.events.emit('status', { status: 'idle' });
    d.events.emit('status', { status: 'working' });
    d.events.emit('message', turn('turn:after', s.id, { model: 'fable' }));
    const u = usageOf(env.sessions.messages(s.id).messages.find((m) => m.id === 'turn:after'));
    expect(u).toMatchObject({ requestedModel: 'opus', model: 'fable' });
  });
});
