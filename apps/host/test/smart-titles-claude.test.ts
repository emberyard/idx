import { afterEach, describe, expect, it, vi } from 'vitest';
import { SMART_TITLES, resolveSmartEngine, smartDisplayTitle } from '@idx/protocol/config';
import type { HostSettings } from '@idx/protocol/schemas';
import { decideUpdate } from '../src/sessions/smart-title.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-1763: the Claude engine for chat titles. Fakes only: no SDK, no CLI, no network. */

const answer = JSON.stringify({
  title: 'Quiet sidebar labels for chats',
  summary: 'The sidebar stays calm.\nLabels are rule based.\nLast decision: model tags are extra chips.',
  tags: ['sidebar', 'labels'],
});

let env: SessionEnv;
afterEach(async () => { vi.unstubAllEnvs(); await env.sessions.stopAll(); env.cleanup(); });

function gate(): { promise: Promise<string | null>; open(v?: string | null): void; fail(e: Error): void } {
  let open!: (v: string | null) => void; let fail!: (e: Error) => void;
  const promise = new Promise<string | null>((res, rej) => { open = res; fail = rej; });
  return { promise, open: (v = answer) => open(v), fail };
}

function setup(o: { stored?: HostSettings['smartTitles']; titleCall?: (input: string) => Promise<string | null>; claudeOff?: boolean }) {
  vi.stubEnv('VITEST', ''); // the test host starts with titles off; here the real default applies
  const settings = { ...(o.stored ? { smartTitles: o.stored } : {}) } as HostSettings;
  env = makeSessionEnv({
    autoReply: true,
    settings: { get: () => settings },
    ...(o.titleCall ? { titleCall: o.titleCall } : {}),
  });
}

async function fourTurns(): Promise<string> {
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  for (let i = 0; i < SMART_TITLES.turnsBeforeUpdate; i++) await env.sessions.send(s.id, { text: `message ${i} about the sidebar labels` });
  return s.id;
}

describe('smart titles: the Claude engine (IDX-1763)', () => {
  it('is the default when Claude is usable, and runs after the send without holding it up', async () => {
    const g = gate();
    const calls: string[] = [];
    setup({ titleCall: (input) => { calls.push(input); return g.promise; } });
    const id = await fourTurns(); // every send resolved while the title call is still open
    expect(calls).toHaveLength(1);
    expect(calls[0]).toContain('New turns');
    expect(env.sessions.get(id).smart).toBeUndefined();
    const before = env.sessions.get(id);
    g.open();
    await vi.waitFor(() => expect(env.sessions.get(id).smart?.title).toBe('Quiet sidebar labels for chats'));
    const after = env.sessions.get(id);
    expect(after.lastActivityAt).toBe(before.lastActivityAt); // a title never moves the chat up the list
    expect(after.updatedAt).toBe(before.updatedAt);
    expect(smartDisplayTitle(after)).toBe('Quiet sidebar labels for chats');
  });

  it('never replaces a title the person wrote', async () => {
    const g = gate();
    setup({ titleCall: () => g.promise });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.sessions.rename(s.id, 'My own name');
    for (let i = 0; i < SMART_TITLES.turnsBeforeUpdate; i++) await env.sessions.send(s.id, { text: `message ${i}` });
    g.open();
    await vi.waitFor(() => expect(env.sessions.get(s.id).smart?.summary).toBeTruthy());
    const done = env.sessions.get(s.id);
    expect(done.smart?.title).toBeUndefined();
    expect(smartDisplayTitle(done)).toBe('My own name');
  });

  it('a failed call writes nothing, does not break the chat, and is not retried at once', async () => {
    const calls: number[] = [];
    setup({ titleCall: () => { calls.push(1); return Promise.reject(new Error('signed out')); } });
    const id = await fourTurns();
    await vi.waitFor(() => expect(calls).toHaveLength(1));
    await env.sessions.send(id, { text: 'one more' });
    expect(env.sessions.get(id).smart).toBeUndefined();
    expect(calls).toHaveLength(1); // the failure rest (ticket 1384) holds automatic updates back
  });

  it('does nothing when Claude cannot write titles here (no call wired), even if it was chosen', async () => {
    setup({ stored: 'claude' });
    const id = await fourTurns();
    expect(env.sessions.get(id).smart).toBeUndefined();
  });

  it('a stored Off stays off', async () => {
    const calls: number[] = [];
    setup({ stored: 'off', titleCall: () => { calls.push(1); return Promise.resolve(answer); } });
    await fourTurns();
    expect(calls).toHaveLength(0);
  });
});

describe('smart titles: choosing the engine (IDX-1763)', () => {
  it('nothing stored: Claude when usable, else the local model; a stored choice is kept', () => {
    expect(SMART_TITLES.defaultEngine).toBe('claude');
    expect(resolveSmartEngine(undefined, { claudeUsable: true })).toBe('claude');
    expect(resolveSmartEngine(undefined, { claudeUsable: false })).toBe('local');
    expect(resolveSmartEngine('local', { claudeUsable: true })).toBe('local');
    expect(resolveSmartEngine('off', { claudeUsable: true })).toBe('off');
    expect(resolveSmartEngine('claude', { claudeUsable: false })).toBe('off');
    expect(resolveSmartEngine('gemini', { claudeUsable: true, geminiOff: true })).toBe('off');
  });

  it('keeps the daily cap and the per-chat interval for the new engine', () => {
    const base = { engine: 'claude' as const, onDemand: false, active: true, assistantTurns: 9, sinceLastMs: null, dailyCount: 0, busy: false };
    expect(decideUpdate(base)).toBe('run');
    expect(decideUpdate({ ...base, dailyCount: SMART_TITLES.dailyCap })).toBe('capped');
    expect(decideUpdate({ ...base, sinceLastMs: SMART_TITLES.minIntervalMs - 1 })).toBe('interval');
    expect(SMART_TITLES.engines).toContain('claude');
  });
});
