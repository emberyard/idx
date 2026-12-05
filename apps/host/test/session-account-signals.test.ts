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

  it('ticket 1647: a report from the CLI launched under account A is saved under A, even when the chat moved to B while it stopped', async () => {
    const got: Array<[string, string, unknown]> = [];
    env = makeSessionEnv({
      accountSignals: { usage: (id, info) => got.push(['usage', id, info]), account: (id, info) => got.push(['account', id, info]), models: () => undefined },
      configure: (d) => {
        // The old CLI is slow to stop: its last report arrives after the chat's account already changed.
        const stop = d.stop.bind(d);
        d.stop = async () => { d.events.emit('usage', { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.98 }); await stop(); };
      },
    });
    const a = await env.profiles.create('claude-subscription', 'Account A');
    const b = await env.profiles.create('claude-subscription', 'Account B');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: a.id });
    await env.sessions.send(s.id, { text: 'hi' });
    const first = env.lastDriver();
    const moved = await env.sessions.setAccount(s.id, b.id);
    expect(moved.profileId).toBe(b.id);
    const late = got.filter(([k]) => k === 'usage');
    expect(late).toHaveLength(1);
    expect(late[0]![1]).toBe(a.id); // before: saved under B, the chat's new account
    // The new CLI's own reports belong to B.
    const second = env.lastDriver();
    expect(second).not.toBe(first);
    second.events.emit('usage', { status: 'allowed', rateLimitType: 'seven_day', utilization: 0.67 });
    expect(got.filter(([k]) => k === 'usage').map(([, id]) => id)).toEqual([a.id, b.id]);
  });

  it('ticket 1647: a start that races the account switch is launched with the NEW account\'s sign-in, never the old one', async () => {
    let racing: (() => Promise<unknown>) | undefined;
    env = makeSessionEnv({
      configure: (d) => {
        const stop = d.stop.bind(d);
        d.stop = async () => { await racing?.(); await stop(); };
      },
    });
    const a = await env.profiles.create('claude-subscription', 'Account A');
    const b = await env.profiles.create('claude-subscription', 'Account B');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: a.id });
    await env.sessions.send(s.id, { text: 'hi' });
    // While the old CLI stops, something else (the eager resume, a phone send) starts the chat.
    racing = () => { racing = undefined; return env.sessions.resume(s.id); };
    await env.sessions.setAccount(s.id, b.id);
    const dirOf = (d: ReturnType<typeof env.lastDriver>): string => d.started?.profileEnv?.CLAUDE_CONFIG_DIR ?? '';
    expect(dirOf(env.lastDriver())).toContain(b.id);
    expect(dirOf(env.lastDriver())).not.toContain(a.id);
  });

  it('ticket 1648: a limit notice from the CLI launched as B, written after the chat moved to A, is stored for B', async () => {
    env = makeSessionEnv({
      configure: (d) => {
        const stop = d.stop.bind(d);
        d.stop = async () => { d.events.emit('message', { id: 'limit:late', sessionId: 'x', role: 'system', ts: env.deps.now(), parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached · weekly limit', limitStatus: 'rejected', resetsAt: env.deps.now() + 9_000_000 }] }); await stop(); };
      },
    });
    const b = await env.profiles.create('claude-subscription', 'Account B');
    const a = await env.profiles.create('claude-subscription', 'Account A');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: b.id });
    await env.sessions.send(s.id, { text: 'hi' });
    await env.sessions.setAccount(s.id, a.id);
    const notice = env.sessions.messages(s.id).messages.flatMap((m) => m.parts).find((p) => p.type === 'notice' && p.kind === 'limit');
    expect(notice).toMatchObject({ accountId: b.id });
  });

  it('ticket 1649: a turn the CLI fails with "can\'t use your subscription" marks the account it was launched with as refused, with the CLI\'s words', async () => {
    const got: Array<[string, string]> = [];
    env = makeSessionEnv({ accountSignals: { usage: () => undefined, account: () => undefined, models: () => undefined, refused: (id, reason) => got.push([id, reason]) } });
    const a = await env.profiles.create('claude-subscription', 'Account A');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: a.id });
    await env.sessions.send(s.id, { text: 'hi' });
    env.lastDriver().setStatus({ status: 'error', attention: 'error', detail: 'Other failure' });
    expect(got).toEqual([]);
    env.lastDriver().setStatus({ status: 'working' });
    const words = "Claude Code can't use your Claude subscription, usually because a payment is past due";
    env.lastDriver().setStatus({ status: 'error', attention: 'error', detail: words });
    expect(got).toEqual([[a.id, words]]);
  });
});
