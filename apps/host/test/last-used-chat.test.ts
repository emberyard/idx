import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv | undefined;
afterEach(async () => { if (!env) return; await env.sessions.stopAll(); env.cleanup(); env = undefined; });

describe('IDX-827: a new chat starts on the CLI\'s last model, effort and mode', () => {
  it('a chat started with nothing chosen (the phone, a plain new chat) takes them; they reach the driver and the chat', async () => {
    const e = makeSessionEnv({ lastUsed: true, accountModels: async () => [{ id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }] });
    env = e;
    const first = await e.sessions.create({ projectId: e.projectId, kind: 'claude', model: 'opus', permissionMode: 'plan', chatOptions: { effort: 'high' } });
    expect(first.model).toBe('opus');
    const next = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    expect(next).toMatchObject({ model: 'opus', permissionMode: 'plan', chatOptions: { effort: 'high' } });
    expect(e.sessions.get(next.id).model).toBe('opus'); // what launch() reads to build the CLI's --model
  });

  it('changing model, mode or effort mid-chat updates the remembered ones', async () => {
    const e = makeSessionEnv({ lastUsed: true, accountModels: async () => [{ id: 'opus', name: 'Opus' }, { id: 'sonnet', name: 'Sonnet' }] });
    env = e;
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude', model: 'opus' });
    await e.sessions.setModel(s.id, 'sonnet');
    await e.sessions.setMode(s.id, 'accept-edits');
    await e.sessions.setChatOptions(s.id, { effort: 'low' });
    const next = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    expect(next).toMatchObject({ model: 'sonnet', permissionMode: 'accept-edits', chatOptions: { effort: 'low' } });
  });

  it('a remembered model that left the CLI\'s list falls back to the CLI default; Bypass is never inherited', async () => {
    let list = [{ id: 'old-model', name: 'Old' }];
    const e = makeSessionEnv({ lastUsed: true, accountModels: async () => list });
    env = e;
    await e.sessions.create({ projectId: e.projectId, kind: 'claude', model: 'old-model', permissionMode: 'bypass' });
    list = [{ id: 'new-model', name: 'New' }];
    const next = await e.sessions.create({ projectId: e.projectId, kind: 'claude' });
    expect(next.model).toBeUndefined();
    expect(next.permissionMode).not.toBe('bypass');
  });

  it('an explicit choice is never overridden', async () => {
    const e = makeSessionEnv({ lastUsed: true });
    env = e;
    await e.sessions.create({ projectId: e.projectId, kind: 'claude', model: 'opus', permissionMode: 'plan' });
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude', model: 'sonnet', permissionMode: 'ask' });
    expect(s).toMatchObject({ model: 'sonnet', permissionMode: 'ask' });
  });

  it('a desktop chat (asPicked) starts exactly as its pickers show: no model or effort chosen = the CLI default, not the last ones', async () => {
    const e = makeSessionEnv({ lastUsed: true, accountModels: async () => [{ id: 'opus', name: 'Opus' }] });
    env = e;
    await e.sessions.create({ projectId: e.projectId, kind: 'claude', model: 'opus', permissionMode: 'plan', chatOptions: { effort: 'high' } });
    const s = await e.sessions.create({ projectId: e.projectId, kind: 'claude', permissionMode: 'ask', asPicked: true });
    expect(s.model).toBeUndefined();
    expect(s.chatOptions?.effort).toBeUndefined();
    expect(s.permissionMode).toBe('ask');
  });

  it('IDX-1957: a billed Cursor model is never carried to a chat that names none; an included one is', async () => {
    const e = makeSessionEnv({ lastUsed: true, rulesSettings: { sandboxCleanupDays: 0 }, accountModels: async () => [{ id: 'composer-2.5', name: 'Composer' }, { id: 'gpt-5.2', name: 'GPT' }] });
    env = e;
    await e.sessions.create({ projectId: e.projectId, kind: 'cursor', model: 'gpt-5.2', asPicked: true });
    expect((await e.sessions.create({ projectId: e.projectId, kind: 'cursor' })).model).toBeUndefined();
    await e.sessions.create({ projectId: e.projectId, kind: 'cursor', model: 'composer-2.5', asPicked: true });
    expect((await e.sessions.create({ projectId: e.projectId, kind: 'cursor' })).model).toBe('composer-2.5');
  });
});
