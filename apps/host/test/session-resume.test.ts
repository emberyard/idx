import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { EAGER_RESUME_COUNT, PERF } from '@idx/protocol/config';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

/** Creates a session that has been prompted once (so it has a provider transcript). */
async function prompted(title?: string) {
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', ...(title ? { title } : {}) });
  await env.sessions.send(s.id, { text: 'hello' });
  return s;
}

describe('resume', () => {
  it('resumes a prompted session from its provider id and expires stale permissions as deny', async () => {
    env = makeSessionEnv();
    const s = await prompted();
    env.lastDriver().requestPermission({ id: 'p', tool: 'Bash' });
    await env.sessions.stopAll();
    const r = await env.sessions.resume(s.id);
    expect(env.lastDriver().resumedFrom).toEqual({ providerSessionId: `fake-${s.id}`, fork: false });
    expect(r.status).toBe('idle');
    expect(env.sessions.messages(s.id).pendingPermissions).toEqual([]);
    const expired = env.eventsOf('session.event').map((e) => e.event).filter((e) => e.type === 'permission').at(-1);
    expect(expired).toMatchObject({ permission: { id: 'p', resolvedAs: 'deny' } });
    expect(env.attention.list()).toEqual([]);
    expect(await env.sessions.resume(s.id)).toEqual(r);
    expect(env.made).toHaveLength(2);
  });

  it('starts a never-prompted session fresh instead of resuming it (no transcript yet)', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.stopAll();
    await env.sessions.resume(s.id);
    const d = env.lastDriver();
    expect(d.calls.map((c) => c.method)).toEqual(['start']);
    expect(d.resumedFrom).toBeNull();
    expect(env.sessions.isLive(s.id)).toBe(true);
  });

  it('retries a dead driver on the same instance', async () => {
    env = makeSessionEnv();
    const s = await prompted();
    const d = env.lastDriver();
    d.crash('Claude process exited unexpectedly');
    const r = await env.sessions.resume(s.id);
    expect(env.made).toHaveLength(1);
    expect(d.calls.at(-1)?.method).toBe('resume');
    expect(r.status).toBe('idle');
    expect('lastError' in r).toBe(false);
  });

  it('resumes a paused driver (terminal handoff over) on the same instance; send does it automatically', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await prompted();
    const d = env.lastDriver();
    d.events.emit('paused', { providerSessionId: `fake-${s.id}`, command: 'claude', args: [], cwd: env.root });
    await env.sessions.send(s.id, { text: 'back from terminal' });
    expect(env.made).toHaveLength(1);
    expect(d.calls.map((c) => c.method)).toEqual(['start', 'send', 'resume', 'send']);
  });

  it('keeps a waiting question across resume', async () => {
    env = makeSessionEnv();
    const s = await prompted();
    env.lastDriver().setStatus({ status: 'needs_you', attention: 'question' });
    await env.sessions.stopAll();
    expect((await env.sessions.resume(s.id)).status).toBe('needs_you');
  });

  it('shows "Resume failed" instead of silently falling back, and retries', async () => {
    let fail = false;
    env = makeSessionEnv({ configure: (d) => { if (fail) d.failResume = new Error('no transcript'); } });
    const s = await prompted();
    await env.sessions.stopAll();
    fail = true;
    const failed = await env.sessions.resume(s.id);
    expect(failed).toMatchObject({ status: 'error', lastError: 'Resume failed: no transcript' });
    expect(env.sessions.isLive(s.id)).toBe(false);
    expect(env.attention.list()[0]?.kind).toBe('error');
    await expect(env.sessions.send(s.id, { text: 'x' })).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    fail = false;
    const ok = await env.sessions.resume(s.id);
    expect(ok.status).toBe('idle');
    expect('lastError' in ok).toBe(false);
  });

  it('send auto-resumes a session that is not live', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await prompted();
    await env.sessions.stopAll();
    await env.sessions.send(s.id, { text: 'back' });
    expect(env.lastDriver().resumedFrom?.fork).toBe(false);
    expect(env.sessions.get(s.id).status).toBe('done');
  });
});

describe('fork', () => {
  it('creates a sibling session with copied history resumed with fork:true', async () => {
    env = makeSessionEnv();
    const src = await prompted('Auth');
    const f = await env.sessions.fork(src.id);
    expect(f).toMatchObject({ title: 'Auth (fork)', projectId: env.projectId, providerSessionId: `fake-fork-${f.id}` });
    expect(env.lastDriver().resumedFrom).toEqual({ providerSessionId: `fake-${src.id}`, fork: true });
    expect(env.sessions.messages(f.id).messages.map((m) => m.parts)).toEqual([[{ type: 'text', text: 'hello' }]]);
  });

  it('refuses to fork a session with no provider history', async () => {
    env = makeSessionEnv({ configure: (d) => { d.failStart = new Error('x'); } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await expect(env.sessions.fork(s.id)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('refuses to fork a session that was never prompted', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await expect(env.sessions.fork(s.id)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });
});

describe('eager resume', () => {
  it('IDX-157: by default (EAGER_RESUME_COUNT = 0) no recent chat starts; only chats on screen do', async () => {
    expect(EAGER_RESUME_COUNT).toBe(0);
    env = makeSessionEnv();
    const ids: string[] = [];
    for (let i = 0; i < 4; i++) {
      env.tick(10);
      const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
      await env.sessions.send(s.id, { text: 'hi' });
      ids.push(s.id);
    }
    await env.sessions.stopAll();
    const before = env.made.length;
    expect(await env.sessions.resumeRecent(EAGER_RESUME_COUNT)).toEqual([]);
    expect(env.made.length).toBe(before);
    const onScreen = await env.sessions.resumeRecent(EAGER_RESUME_COUNT, undefined, [ids[1]!]);
    expect(onScreen.map((s) => s.id)).toEqual([ids[1]]);
  });

  it('resumes only the N most recent non-archived claude sessions when asked for N', async () => {
    env = makeSessionEnv();
    const ids: string[] = [];
    for (let i = 0; i < 10; i++) {
      env.tick(10);
      ids.push((await env.sessions.create({ projectId: env.projectId, kind: 'claude' })).id);
    }
    await env.sessions.archive(ids[9]!);
    await env.sessions.stopAll();
    const before = env.made.length;
    const resumed = await env.sessions.resumeRecent(8);
    expect(resumed.map((s) => s.id)).toEqual(ids.slice(1, 9).reverse());
    expect(env.made.length - before).toBe(8);
  });

  it('runs eager resumes at most PERF.eagerResumeConcurrency at a time, results in recency order', async () => {
    let inFlight = 0; let peak = 0;
    env = makeSessionEnv({ configure: (d) => {
      const resume = d.resume.bind(d);
      d.resume = async (o) => { inFlight++; peak = Math.max(peak, inFlight); await new Promise((r) => setTimeout(r, 5)); inFlight--; return resume(o); };
    } });
    const ids: string[] = [];
    for (let i = 0; i < 6; i++) {
      env.tick(10);
      const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
      await env.sessions.send(s.id, { text: 'hi' });
      ids.push(s.id);
    }
    await env.sessions.stopAll();
    const resumed = await env.sessions.resumeRecent(6);
    expect(resumed.map((s) => s.id)).toEqual([...ids].reverse());
    expect(peak).toBe(PERF.eagerResumeConcurrency);
  });

  it('settles sessions left "working" by a previous host (no driver runs them), so no turn shows as live', async () => {
    env = makeSessionEnv();
    const a = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const b = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().setStatus({ status: 'working' });
    env.deps.db.prepare("UPDATE sessions SET status = 'working' WHERE id = ?").run(a.id);
    await env.sessions.stopAll();
    expect(env.sessions.settleOrphans()).toEqual([a.id, b.id].sort());
    expect(env.sessions.get(a.id).status).toBe('idle');
    expect(env.sessions.get(b.id).status).toBe('idle');
  });

  it('IDX-93 / IDX-101: settles Gemini and Claude chats left "waiting" by a reply that ended with "?" to done; real asks stay', async () => {
    env = makeSessionEnv();
    const gem = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const claude = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const asking = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.stopAll();
    env.deps.db.prepare("UPDATE sessions SET kind = 'gemini' WHERE id IN (?, ?)").run(gem.id, asking.id);
    for (const s of [gem, claude]) env.attention.sync({ id: s.id, projectId: env.projectId, status: 'needs_you' }, false, 'question');
    env.attention.sync({ id: asking.id, projectId: env.projectId, status: 'needs_you' }, true, 'permission');
    env.deps.db.prepare("UPDATE sessions SET status = 'needs_you' WHERE id IN (?, ?, ?)").run(gem.id, claude.id, asking.id);
    env.sessions.settleOrphans();
    expect(env.sessions.get(gem.id).status).toBe('done');
    expect(env.attention.list().find((a) => a.sessionId === gem.id)?.kind).toBe('done');
    expect(env.sessions.get(claude.id).status).toBe('done');
    expect(env.attention.list().find((a) => a.sessionId === claude.id)?.kind).toBe('done');
    expect(env.sessions.get(asking.id).status).toBe('needs_you');
  });

  it('settleOrphans leaves a session whose driver is running alone', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    env.lastDriver().setStatus({ status: 'working' });
    expect(env.sessions.settleOrphans()).toEqual([]);
    expect(env.sessions.get(s.id).status).toBe('working');
  });

  it('stops live sessions of one project only', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.stopProject('other');
    expect(env.sessions.isLive(s.id)).toBe(true);
    await env.sessions.stopProject(env.projectId);
    expect(env.sessions.isLive(s.id)).toBe(false);
  });
});

describe('paused or dead drivers', () => {
  it('records model/mode on the row without calling a paused driver; answering needs a usable driver', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'p', tool: 'Bash' });
    d.events.emit('paused', { providerSessionId: `fake-${s.id}`, command: 'claude', args: [], cwd: env.root });
    await env.sessions.interrupt(s.id);
    expect((await env.sessions.setModel(s.id, 'm')).model).toBe('m');
    await expect(env.sessions.answerPermission(s.id, 'p', 'allow')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(d.calls.map((c) => c.method)).toEqual(['start']);
  });
});

describe('archived sessions', () => {
  it('refuses to resume an archived session (Conflict) and launches nothing', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.archive(s.id);
    const before = env.made.length;
    await expect(env.sessions.resume(s.id)).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
    expect(env.made.length).toBe(before);
    expect(env.sessions.isLive(s.id)).toBe(false);
  });
});

describe('Polish A: one CLI per chat, visible chats first', () => {
  it('concurrent resumes of one session spawn ONE driver (eager resume + send + pop-out racing)', async () => {
    env = makeSessionEnv({ autoReply: true });
    const s = await prompted();
    await env.sessions.stopAll();
    const before = env.made.length;
    const [a, b] = await Promise.all([env.sessions.resume(s.id), env.sessions.resume(s.id), env.sessions.send(s.id, { text: 'racing' })]);
    expect(env.made.length - before).toBe(1);
    // Before the fix the second caller found the first one's half-launched entry and resumed it AGAIN (a 2nd CLI).
    expect(env.made.slice(before).flatMap((d) => d.calls).filter((c) => c.method === 'resume' || c.method === 'start')).toHaveLength(1);
    expect(a).toEqual(b);
    expect(env.sessions.isLive(s.id)).toBe(true);
  });

  it('resumeOrder puts on-screen chats first, then the most recent, skipping unknown and repeated ids', async () => {
    env = makeSessionEnv();
    const old = await prompted('old');
    const mid = await prompted('mid');
    const fresh = await prompted('fresh');
    const order = env.sessions.resumeOrder(2, ['nope', old.id, old.id]).map((x) => x.id);
    expect(order[0]).toBe(old.id);
    expect(order).toHaveLength(2);
    expect(order[1]).toBe(fresh.id);
    expect(order).not.toContain(mid.id);
  });

  it('IDX-430: a chat with an open request is not eagerly resumed, in front at launch or not; its request stays', async () => {
    env = makeSessionEnv();
    const front = await prompted('front');
    env.lastDriver().requestPermission({ id: 'pf', tool: 'Bash' });
    const back = await prompted('back');
    env.lastDriver().requestPermission({ id: 'pb', tool: 'Bash' });
    const plain = await prompted('plain');
    await env.sessions.stopAll();
    const ids = (order: { id: string }[]) => order.map((x) => x.id);
    expect(ids(env.sessions.resumeOrder(5, [front.id]))).toEqual([plain.id]);
    const before = env.made.length;
    const resumed = await env.sessions.resumeRecent(5, undefined, [front.id]);
    expect(resumed.map((x) => x.id)).toEqual([plain.id]);
    expect(env.made.length - before).toBe(1);
    for (const id of [front.id, back.id]) {
      expect(env.sessions.isLive(id)).toBe(false);
      expect(env.sessions.messages(id).pendingPermissions).toHaveLength(1);
    }
    // The person's click (Resume and allow) still resumes it, as before.
    await env.sessions.resume(front.id);
    expect(env.sessions.messages(front.id).pendingPermissions).toEqual([]);
  });

  it('IDX-38: Gemini ACP chats join the resume order; an agy (terminal-only) chat never does', async () => {
    env = makeSessionEnv();
    const c = await prompted('claude');
    const ins = env.deps.db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, provider_session_id, created_at, updated_at, last_event_at) VALUES (?, ?, 'gemini', 'gemini', 'G', 'idle', ?, 1, 1, ?)");
    ins.run('g-acp', env.projectId, 'gemini:0e8b714c-9727-4e29-aab7-a45a93f9b6e0', 9e15);
    ins.run('g-agy', env.projectId, 'agy:0e8b714c-9727-4e29-aab7-a45a93f9b6e1', 9e15 + 1);
    const order = env.sessions.resumeOrder(5, ['g-agy']).map((x) => x.id);
    expect(order).toContain('g-acp');
    expect(order).toContain(c.id);
    expect(order).not.toContain('g-agy');
  });

  it("IDX-38: a Gemini draft never gets Claude's model list", async () => {
    env = makeSessionEnv();
    expect(await env.sessions.models(undefined, 'gemini')).toEqual([]);
  });
});
