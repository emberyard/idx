import { CURSOR_CLI, PHONE_REMOTE } from '@idx/protocol/config';
import { describe, expect, it } from 'vitest';
import { GUARD_COPY, guardCall, type GuardContext } from '../src/phone/guard.js';

/** IDX-1689: a phone may switch a started chat to another model of its own CLI and account, and nothing else about it. */
interface Chat { kind: string; profileId: string; terminal: boolean }
const chats: Record<string, Chat> = {
  c1: { kind: 'claude', profileId: 'personal', terminal: false },
  term: { kind: 'claude', profileId: 'personal', terminal: true },
  agy: { kind: 'gemini', profileId: 'agy', terminal: false },
  api: { kind: 'claude', profileId: 'api', terminal: false },
  gapi: { kind: 'gemini', profileId: 'gkey', terminal: false },
  cur: { kind: 'cursor', profileId: 'cursor', terminal: false },
  shell: { kind: 'shell', profileId: 'personal', terminal: false },
  lost: { kind: 'claude', profileId: 'gone', terminal: false },
};
const accounts: Record<string, { provider: string; kind?: string; metered?: boolean }> = {
  personal: { provider: 'claude' }, api: { provider: 'claude', metered: true }, agy: { provider: 'gemini', kind: 'antigravity-default' },
  gkey: { provider: 'gemini', metered: true }, cursor: { provider: 'cursor' },
};
const lists: Record<string, Array<{ value: string; description?: string }>> = {
  personal: [{ value: 'default' }, { value: 'opus' }, { value: 'sonnet' }],
  api: [{ value: 'opus' }], agy: [{ value: 'gemini-x' }], gkey: [{ value: 'gemini-x' }],
  cursor: [{ value: 'composer-2', description: `Fast · ${CURSOR_CLI.copy.includedBadge}` }, { value: 'gpt-big', description: CURSOR_CLI.copy.meteredBadge }, { value: 'unbadged' }],
};
const asked: string[] = [];
const ctx: GuardContext = {
  folders: async () => [],
  account: (id) => accounts[id ?? 'personal'] ?? null,
  modelChange: {
    chat: (id) => chats[id] ?? null,
    models: async (profileId) => { asked.push(profileId); return lists[profileId] ?? []; },
  },
};

describe('IDX-1689: session.setModel from a phone', () => {
  it('is on the phone list, so the model list read (account.models) and the change both reach the guard', () => {
    expect(PHONE_REMOTE.methods).toContain('session.setModel');
    expect(PHONE_REMOTE.methods).toContain('account.models');
  });

  it('happy path: a model from the chat\'s own list; only id and model are forwarded', async () => {
    expect(await guardCall('session.setModel', { id: 'c1', model: 'opus', profileId: 'api', mode: 'bypass', extra: 1 }, ctx)).toEqual({ ok: true, params: { id: 'c1', model: 'opus' } });
    expect(await guardCall('session.setModel', { id: 'cur', model: 'composer-2' }, ctx)).toEqual({ ok: true, params: { id: 'cur', model: 'composer-2' } });
  });

  it('judges the CHAT\'s account list, not the one the phone names', async () => {
    asked.length = 0;
    await guardCall('session.setModel', { id: 'c1', model: 'opus', profileId: 'agy' }, ctx);
    expect(asked).toEqual(['personal']);
  });

  it('refuses a model that is not in that CLI\'s own list (and a made-up or empty one)', async () => {
    expect(await guardCall('session.setModel', { id: 'c1', model: 'gpt-9' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.unlisted });
    expect(await guardCall('session.setModel', { id: 'c1', model: '' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.unlisted });
    expect(await guardCall('session.setModel', { id: 'c1', model: 'x'.repeat(PHONE_REMOTE.modelMaxChars + 1) }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.unlisted });
    expect(await guardCall('session.setModel', { id: 'c1', model: 5 }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.unlisted });
    expect(await guardCall('session.setModel', { model: 'opus' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.unlisted });
  });

  it('refuses a billed Cursor model, and one with no badge (not known to be included)', async () => {
    expect(await guardCall('session.setModel', { id: 'cur', model: 'gpt-big' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.billed });
    expect(await guardCall('session.setModel', { id: 'cur', model: 'unbadged' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.billed });
  });

  it('refuses a billed account (a metered Claude or Gemini key)', async () => {
    expect(await guardCall('session.setModel', { id: 'api', model: 'opus' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.metered });
    expect(await guardCall('session.setModel', { id: 'gapi', model: 'gemini-x' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.metered });
  });

  it('refuses a terminal chat, an Antigravity chat, a plain shell, an unknown chat and an unknown account', async () => {
    expect(await guardCall('session.setModel', { id: 'term', model: 'opus' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.terminal });
    expect(await guardCall('session.setModel', { id: 'agy', model: 'gemini-x' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.antigravity });
    expect(await guardCall('session.setModel', { id: 'shell', model: 'opus' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.kind });
    expect(await guardCall('session.setModel', { id: 'nope', model: 'opus' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.kind });
    expect(await guardCall('session.setModel', { id: 'lost', model: 'opus' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.model.account });
  });

  it('a Mac that cannot judge (no chat facts) refuses; so does a list that fails to load', async () => {
    expect(await guardCall('session.setModel', { id: 'c1', model: 'opus' }, { folders: async () => [] })).toEqual({ ok: false, message: GUARD_COPY.method });
    const broken: GuardContext = { ...ctx, modelChange: { chat: (id) => chats[id] ?? null, models: async () => { throw new Error('x'); } } };
    expect(await guardCall('session.setModel', { id: 'c1', model: 'opus' }, broken)).toEqual({ ok: false, message: GUARD_COPY.model.unlisted });
  });

  it('moving a started chat to another account stays off the phone', async () => {
    for (const m of ['session.setAccount', 'session.setModelAndAccount']) expect(await guardCall(m, { id: 'c1', profileId: 'personal2' }, ctx)).toEqual({ ok: false, message: GUARD_COPY.method });
  });
});
