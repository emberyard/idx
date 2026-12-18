import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { SessionStoreFns } from '@idx/adapter-claude';
import type { ResumeOptions } from '@idx/protocol/driver';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { afterEach, describe, expect, it } from 'vitest';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** IDX-227: Rewind to an earlier prompt: plan (dry run), code only, conversation only (a fork), both, errors. */

class Fake extends FakeDriver {
  resumeOpts: ResumeOptions[] = [];
  override async resume(opts: ResumeOptions): Promise<void> { this.resumeOpts.push(opts); await super.resume(opts); }
}
type SessionMessage = Awaited<ReturnType<SessionStoreFns['getSessionMessages']>>[number];
const crow = (type: 'user' | 'assistant', uuid: string, text: string): SessionMessage => ({
  type, uuid, session_id: 'p1', parent_tool_use_id: null, parent_agent_id: null,
  message: type === 'user' ? { role: 'user', content: text } : { id: `m-${uuid}`, content: [{ type: 'text', text }] },
}) as SessionMessage;

let env: TestEnv;
let sessions: SessionService;
let made: Fake[];
let rows: SessionMessage[];
afterEach(async () => { await sessions.stopAll(); env.cleanup(); });

function setup(opts: { checkpoints?: boolean } = {}): string {
  env = makeTestEnv();
  made = []; rows = [];
  const secrets = unlockedSecrets(env.deps);
  const profiles = new ProfileService(env.deps, secrets, { home: env.root, env: {} });
  const projects = new ProjectService(env.deps);
  const fns: SessionStoreFns = {
    listSessions: (async () => []) as unknown as SessionStoreFns['listSessions'],
    getSessionInfo: (async () => undefined) as SessionStoreFns['getSessionInfo'],
    getSessionMessages: (async () => rows) as SessionStoreFns['getSessionMessages'],
  };
  const mk = (kind: 'claude' | 'gemini') => (id: string) => { const d = new Fake(id, { now: env.deps.now, kind, autoReply: true, checkpoints: opts.checkpoints !== false }); made.push(d); return d; };
  sessions = new SessionService({
    ...env.deps, projects, profiles, attention: new AttentionService(env.deps), home: env.root, claudeSessions: fns,
    drivers: { claude: mk('claude'), gemini: mk('gemini') },
  });
  return projects.list()[0]?.id ?? projects.create({ path: env.root }).id;
}

/** Two prompts; the second edits `a.txt`. Returns the ids and the CLI transcript the fork reads. */
async function twoTurns(projectId: string): Promise<{ sid: string; u1: string; u2: string; file: string }> {
  const file = join(env.root, 'a.txt');
  writeFileSync(file, 'original\n');
  const s = await sessions.create({ projectId, kind: 'claude' });
  await sessions.send(s.id, { text: 'first question' });
  await sessions.send(s.id, { text: 'edit a.txt' });
  const users = sessions.messages(s.id, { limit: 500 }).messages.filter((m) => m.role === 'user');
  const [u1, u2] = [users[0]!.id, users[1]!.id];
  rows = [crow('user', u1, 'first question'), crow('assistant', 'a1', 'echo'), crow('user', u2, 'edit a.txt'), crow('assistant', 'a2', 'echo')];
  return { sid: s.id, u1, u2, file };
}
const noticesOf = (id: string) => sessions.messages(id, { limit: 500 }).messages.flatMap((m) => m.parts.filter((p) => p.type === 'notice' && p.kind === 'rewind'));

describe('rewindPlan', () => {
  it('Claude with a checkpoint: files that would change (dry run, nothing touched) and a conversation restore', async () => {
    const { sid, u2, file } = await twoTurns(setup());
    const before = readFileSync(file, 'utf8');
    const plan = await sessions.rewindPlan(sid, u2);
    expect(plan).toMatchObject({ provider: 'claude', prompt: 'edit a.txt', terminalFallback: false, retentionDays: 30 });
    expect(plan.code.available).toBe(true);
    expect(plan.code.filesChanged).toEqual([file]);
    expect(plan.conversation.available).toBe(true);
    expect(readFileSync(file, 'utf8')).toBe(before); // a dry run restores nothing
    expect(made[0]!.calls.filter((c) => c.method === 'rewindFiles').every((c) => (c.args[1] as { dryRun?: boolean }).dryRun === true)).toBe(true);
  });

  it('no checkpoint on the prompt: "no code restore", conversation still offered', async () => {
    const { sid, u1 } = await twoTurns(setup({ checkpoints: false }));
    const plan = await sessions.rewindPlan(sid, u1);
    expect(plan.code).toMatchObject({ available: false, reason: expect.stringContaining('no restore point') });
    expect(plan.conversation.available).toBe(true);
  });

  it('a swept snapshot reads as plain words (about 30 days), not an SDK error', async () => {
    const { sid, u2 } = await twoTurns(setup());
    made[0]!.rewindOverride = { canRewind: false, error: 'No file checkpoint found for this message.' };
    const plan = await sessions.rewindPlan(sid, u2);
    expect(plan.code.available).toBe(false);
    expect(plan.code.reason).toMatch(/30 days/);
  });

  it('Gemini: no rewind in chat view, with the terminal fallback', async () => {
    const projectId = setup();
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await sessions.send(s.id, { text: 'hello' });
    const u = sessions.messages(s.id, { limit: 50 }).messages.find((m) => m.role === 'user')!;
    const plan = await sessions.rewindPlan(s.id, u.id);
    expect(plan).toMatchObject({ provider: 'gemini', terminalFallback: true });
    expect(plan.code.available || plan.conversation.available).toBe(false);
    expect(plan.conversation.reason).toMatch(/open in terminal and use \/restore/);
    await expect(sessions.rewind(s.id, u.id, 'both')).rejects.toMatchObject({ code: RpcErrorCode.Conflict });
  });

  it('only a chat\'s own prompts can be rewound to', async () => {
    const { sid } = await twoTurns(setup());
    await expect(sessions.rewindPlan(sid, 'nope')).rejects.toMatchObject({ code: RpcErrorCode.InvalidParams });
  });
});

describe('rewind', () => {
  it('code only: bytes come back, the chat stays, a record is added', async () => {
    const { sid, u2, file } = await twoTurns(setup());
    expect(readFileSync(file, 'utf8')).toMatch(/fake edit/);
    const r = await sessions.rewind(sid, u2, 'code');
    expect(readFileSync(file, 'utf8')).toBe('original\n');
    expect(r).toMatchObject({ mode: 'code', previousSessionId: sid, prompt: 'edit a.txt', filesRestored: 1 });
    expect(r.session.id).toBe(sid);
    expect(made).toHaveLength(1);
    expect(noticesOf(sid)).toHaveLength(1);
  });

  it('conversation only: a new chat forked before the prompt; files untouched; the old chat keeps everything and links to it', async () => {
    const { sid, u2, file } = await twoTurns(setup());
    const edited = readFileSync(file, 'utf8');
    const r = await sessions.rewind(sid, u2, 'conversation');
    expect(r.session.id).not.toBe(sid);
    expect(r.filesRestored).toBe(0);
    expect(readFileSync(file, 'utf8')).toBe(edited);
    expect(made.at(-1)!.resumeOpts.at(-1)).toMatchObject({ fork: true, resumeAt: 'a1' });
    const fork = sessions.messages(r.session.id, { limit: 500 }).messages;
    expect(fork.some((m) => m.parts.some((p) => p.type === 'text' && p.text === 'first question'))).toBe(true);
    expect(fork.some((m) => m.parts.some((p) => p.type === 'text' && p.text === 'edit a.txt'))).toBe(false);
    const n = noticesOf(r.session.id)[0]!;
    expect(n).toMatchObject({ title: expect.stringContaining('edit a.txt'), linkSessionId: sid });
    expect(noticesOf(sid)[0]).toMatchObject({ linkSessionId: r.session.id });
    const old = sessions.messages(sid, { limit: 500 }).messages;
    expect(old.some((m) => m.parts.some((p) => p.type === 'text' && p.text === 'edit a.txt'))).toBe(true);
  });

  it('both: files restored and the fork made; the record says how many files', async () => {
    const { sid, u2, file } = await twoTurns(setup());
    const r = await sessions.rewind(sid, u2, 'both');
    expect(readFileSync(file, 'utf8')).toBe('original\n');
    expect(r.session.id).not.toBe(sid);
    expect(r.filesRestored).toBe(1);
    expect(noticesOf(r.session.id)[0]).toMatchObject({ detail: expect.stringContaining('1 file restored') });
  });

  it('the first prompt: the new chat starts empty (nothing earlier to continue from)', async () => {
    const { sid, u1 } = await twoTurns(setup());
    const r = await sessions.rewind(sid, u1, 'conversation');
    const d = made.at(-1)!;
    expect(d.resumeOpts).toHaveLength(0);
    expect(d.started).not.toBeNull();
    expect(sessions.messages(r.session.id, { limit: 50 }).messages.filter((m) => m.role === 'user')).toHaveLength(0);
  });

  it('a swept snapshot: both fails whole (no fork, files as they were); conversation only still works', async () => {
    const { sid, u2, file } = await twoTurns(setup());
    const edited = readFileSync(file, 'utf8');
    made[0]!.rewindOverride = { canRewind: false, error: 'No file checkpoint found for this message.' };
    await expect(sessions.rewind(sid, u2, 'both')).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: expect.stringMatching(/30 days/) });
    expect(made).toHaveLength(1);
    expect(readFileSync(file, 'utf8')).toBe(edited);
    const r = await sessions.rewind(sid, u2, 'conversation');
    expect(r.session.id).not.toBe(sid);
  });

  it('a file changed since: the CLI\'s own reason is shown and nothing is half-done', async () => {
    const { sid, u2 } = await twoTurns(setup());
    // dry run passes, the real restore refuses
    const d = made[0]!;
    const orig = d.rewindFiles.bind(d);
    d.rewindFiles = async (cp, o) => (o?.dryRun ? orig(cp, o) : { canRewind: false, error: 'a.txt was changed after the checkpoint and cannot be restored', filesChanged: [], insertions: 0, deletions: 0 });
    await expect(sessions.rewind(sid, u2, 'both')).rejects.toMatchObject({ message: expect.stringContaining('changed after the checkpoint') });
    expect(made).toHaveLength(1);
    expect(noticesOf(sid)).toHaveLength(0);
  });

  it('a running turn must be stopped first', async () => {
    const { sid, u2 } = await twoTurns(setup());
    made[0]!.events.emit('status', { status: 'working' });
    await expect(sessions.rewind(sid, u2, 'code')).rejects.toMatchObject({ code: RpcErrorCode.Conflict, message: expect.stringContaining('Stop the running reply') });
  });
});
