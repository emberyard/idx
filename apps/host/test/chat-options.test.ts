import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';
import { CODEX_CLI } from '@idx/protocol/config';
import { FakeDriver } from '../src/sessions/fake-driver.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

describe('ticket 202: effort, fast mode and output style of a Claude chat', () => {
  it('a new chat starts the CLI with the options it was created with, and keeps them on the row', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', chatOptions: { effort: 'high', outputStyle: 'Explanatory' } });
    expect(s.chatOptions).toEqual({ effort: 'high', outputStyle: 'Explanatory' });
    expect((env.lastDriver().calls.find((c) => c.method === 'start')?.args[0] as { chatOptions?: unknown }).chatOptions).toEqual({ effort: 'high', outputStyle: 'Explanatory' });
  });

  it('setChatOptions records the change, applies it to the running CLI, and null goes back to the default', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    expect(s.chatOptions).toBeUndefined();
    const a = await env.sessions.setChatOptions(s.id, { effort: 'max', fastMode: true });
    expect(a.chatOptions).toEqual({ effort: 'max', fastMode: true });
    const b = await env.sessions.setChatOptions(s.id, { effort: null, fastMode: false, outputStyle: 'Learning' });
    expect(b.chatOptions).toEqual({ outputStyle: 'Learning' });
    expect(env.lastDriver().calls.filter((c) => c.method === 'setChatOptions').map((c) => c.args[0])).toEqual([
      { effort: 'max', fastMode: true }, { effort: null, fastMode: false, outputStyle: 'Learning' },
    ]);
    const c = await env.sessions.setChatOptions(s.id, { outputStyle: null });
    expect(c.chatOptions).toBeUndefined();
  });

  it('survives a restart of the chat: the next launch gets the stored options', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.setChatOptions(s.id, { effort: 'low' });
    await env.sessions.stopAll();
    await env.sessions.send(s.id, { text: 'hello' });
    const starts = env.made.flatMap((d) => d.calls.filter((c) => c.method === 'start' || c.method === 'resume'));
    expect((starts.at(-1)?.args[0] as { chatOptions?: unknown }).chatOptions).toEqual({ effort: 'low' });
  });

  it('Gemini chats have none of this; the turn record carries what the chat had', async () => {
    env = makeSessionEnv({ gemini: true });
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await expect(env.sessions.setChatOptions(g.id, { effort: 'high' })).rejects.toThrow(/no thinking effort/);
    const ig = await env.sessions.create({ projectId: env.projectId, kind: 'gemini', chatOptions: { effort: 'high' } });
    expect(ig.chatOptions).toBeUndefined();
  });

  it('IDX-1269: a Codex chat takes a thinking effort like Claude: kept on the chat, passed to every launch, applied when it runs', async () => {
    const made: FakeDriver[] = [];
    env = makeSessionEnv({ labs: { allows: (id: string) => id === CODEX_CLI.labId }, codex: (id: string) => { const d = new FakeDriver(id, { kind: 'codex', now: () => 1 }); made.push(d); return d; } } as never);
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: 'codex', permissionMode: 'ask', chatOptions: { effort: 'high', fastMode: true } });
    // Only the effort is kept: fast mode and output style are Claude's.
    expect(s.chatOptions).toEqual({ effort: 'high' });
    expect((made.at(-1)!.calls.find((c) => c.method === 'start')?.args[0] as { chatOptions?: unknown }).chatOptions).toEqual({ effort: 'high' });
    const a = await env.sessions.setChatOptions(s.id, { effort: 'low' });
    expect(a.chatOptions).toEqual({ effort: 'low' });
    expect(made.at(-1)!.calls.filter((c) => c.method === 'setChatOptions').map((c) => c.args[0])).toEqual([{ effort: 'low' }]);
    await expect(env.sessions.setChatOptions(s.id, { fastMode: true })).rejects.toThrow(/thinking effort only/);
  });

  it('a finished turn records the effort, fast mode and style the chat had (only what was chosen)', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const usage = { type: 'usage' as const, inputTokens: 1, outputTokens: 1, durationMs: 5, costUsd: 0, totalCostUsd: 0, totalTokens: 2, model: 'm' };
    const emitTurn = (id: string) => env.lastDriver().events.emit('message', { id, sessionId: s.id, role: 'system', parts: [usage], ts: 5 });
    emitTurn('t1');
    await env.sessions.setChatOptions(s.id, { effort: 'high', fastMode: true, outputStyle: 'Explanatory' });
    emitTurn('t2');
    const parts = env.sessions.messages(s.id).messages.map((m) => m.parts[0] as Record<string, unknown>);
    expect(parts[0]).not.toHaveProperty('effort');
    expect(parts[1]).toMatchObject({ effort: 'high', fastMode: true, outputStyle: 'Explanatory' });
  });

  it('reports the styles and fast-mode state the CLI gave', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().chatInfo = { availableOutputStyles: ['default', 'Explanatory'], outputStyle: 'default', fastModeState: 'off', fastModeDisabledReason: 'extra_usage_disabled' };
    expect(await env.sessions.chatOptionsInfo(s.id)).toEqual({ availableOutputStyles: ['default', 'Explanatory'], outputStyle: 'default', fastModeState: 'off', fastModeDisabledReason: 'extra_usage_disabled' });
  });
});
