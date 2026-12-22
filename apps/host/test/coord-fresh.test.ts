import { MASTER_FRESH as F } from '@idx/protocol/config-master-memory';
import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-1608: the fresh start inside the real session service (fake claude driver): same chat, new conversation, the brief hidden in the next message. */

let env: SessionEnv;
afterEach(async () => { await env?.sessions.stopAll(); env?.cleanup(); });

const master = async (): Promise<string> => (await env.master!.ensure({ projectId: env.projectId })).sessionId;
const sends = (): Array<{ text: string; context?: string }> => env.made.flatMap((d) => d.calls.filter((c) => c.method === 'send').map((c) => c.args[0] as { text: string; context?: string }));

describe('a coordinator chat starts fresh inside the same chat', () => {
  it('at the end of a long turn: same id, new conversation, a divider that holds the brief, the brief handed hidden with the next message', async () => {
    env = makeSessionEnv({ master: true, fresh: true, autoReply: true });
    const id = await master();
    await env.sessions.send(id, { text: 'Ship the pricing page' });
    env.tick(10);
    await env.sessions.send(id, { text: '!ctx=60' }); // a context reading at 60 percent, then the turn ends
    await new Promise((r) => setTimeout(r, 20));
    const after = env.sessions.get(id);
    expect(after.id).toBe(id);
    expect(after.providerSessionId).toBeUndefined(); // the next message starts the CLI anew
    expect(env.sessions.isLive(id)).toBe(false);
    const divider = env.sessions.messages(id, { limit: 200 }).messages.find((m) => m.parts.some((p) => p.type === 'notice' && p.fresh));
    expect(divider?.parts[0]).toMatchObject({ type: 'notice', title: F.copy.dividerTitle, fresh: { reason: 'share', delivered: false } });
    const shown = (divider!.parts[0] as { detail: string }).detail;
    expect(shown).toContain('Owner: Ship the pricing page');

    env.tick(10);
    const before = env.made.length;
    await env.sessions.send(id, { text: 'And the footer?' });
    expect(env.made.length).toBe(before + 1); // a new agent process, not a resume of the old conversation
    const d = env.lastDriver();
    expect(d.resumedFrom).toBeNull();
    expect(d.started).not.toBeNull();
    const last = sends().at(-1)!;
    expect(last.text).toBe('And the footer?');
    expect(last.context).toContain('Fresh start.');
    expect(last.context).toContain('Owner: Ship the pricing page');
    // delivered once: the divider says so, and the next message carries no second brief
    const row = env.sessions.messages(id, { limit: 200 }).messages.find((m) => m.id === divider!.id)!;
    expect(row.parts[0]).toMatchObject({ fresh: { delivered: true } });
    env.tick(10);
    await env.sessions.send(id, { text: 'Thanks' });
    expect(sends().at(-1)!.context ?? '').not.toContain('Fresh start.');
    // the same chat, one conversation for the person: every earlier message is still there
    const texts = env.sessions.messages(id, { limit: 200 }).messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])));
    expect(texts).toContain('Ship the pricing page');
    expect(texts).toContain('And the footer?');
  });

  it('an ordinary chat at the same context share is untouched', async () => {
    env = makeSessionEnv({ master: true, fresh: true, autoReply: true });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hello' });
    env.tick(10);
    await env.sessions.send(s.id, { text: '!ctx=90' });
    await new Promise((r) => setTimeout(r, 20));
    expect(env.sessions.get(s.id).providerSessionId).toBeDefined();
    expect(env.sessions.isLive(s.id)).toBe(true);
    expect(env.sessions.messages(s.id, { limit: 200 }).messages.some((m) => m.parts.some((p) => p.type === 'notice' && p.fresh))).toBe(false);
  });

  it('below the share nothing happens, and a chat that is working is never switched', async () => {
    env = makeSessionEnv({ master: true, fresh: true, autoReply: true });
    const id = await master();
    await env.sessions.send(id, { text: 'hello' });
    env.tick(10);
    await env.sessions.send(id, { text: '!ctx=20' });
    await new Promise((r) => setTimeout(r, 20));
    expect(env.sessions.get(id).providerSessionId).toBeDefined();
    await expect(env.sessions.startFresh(id).then(() => 'ok')).resolves.toBe('ok'); // idle: allowed
  });

  it('Start fresh now refuses a chat that is working and an agent other than Claude', async () => {
    env = makeSessionEnv({ master: true, fresh: true, gemini: true });
    const id = await master();
    await env.sessions.send(id, { text: 'hello' });
    env.sessions.get(id);
    env.lastDriver().setStatus({ status: 'working' }); // the agent says it runs a turn (ticket 1875: nothing else sets a status)
    await expect(env.sessions.startFresh(id)).rejects.toThrow(/still working/);
    const g = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await expect(env.sessions.startFresh(g.id)).rejects.toThrow(/Claude/);
    expect(await env.fresh!.manual(g.id)).toEqual({ started: false, why: 'off' }); // not a coordinator chat
  });
});
