/* Ticket 1914: work goes on through limits, errors and the night. What decides sending, carrying on and staying awake. */
import { afterEach, describe, expect, it } from 'vitest';
import { LIMIT_CONTINUE_COPY, resolveLimitAction, type LimitAccount, type ResolveLimitInput } from '@idx/protocol/config-limit-continue';
import { isPassingError } from '@idx/protocol/passing-retry';
import { KeepAwakeService } from '../src/power/keep-awake-service.js';
import { waitFor } from './helpers.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const envs: SessionEnv[] = [];
afterEach(async () => { for (const e of envs.splice(0)) { await e.sessions.stopAll(); e.sessions.passing.dispose(); try { e.cleanup(); } catch { /* a snapshot dir still being written */ } } });

function open(extra: Parameters<typeof makeSessionEnv>[0] = {}): SessionEnv {
  const env = makeSessionEnv({ autoReply: true, labs: { allows: () => true }, wireLimit: true, ...extra });
  envs.push(env);
  return env;
}
const texts = (env: SessionEnv, id: string, role: 'user' | 'assistant'): string[] => env.sessions.messages(id, { limit: 80 }).messages
  .filter((m) => m.role === role && !m.queued && !m.paused).flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : [])));

const now = 1_000_000;
const acc = (id: string, over: Partial<LimitAccount> = {}): LimitAccount => ({ id, label: id, agent: 'claude', metered: false, antigravity: false, ...over });
const input = (over: Partial<ResolveLimitInput>): ResolveLimitInput => ({
  mode: 'auto', unattended: false, order: [], resetsAt: now + 60_000, now, currentProfileId: 'me', currentAgent: 'claude',
  accounts: [acc('me'), acc('work'), acc('full', { atLimit: true }), acc('out', { unusable: true })], ...over,
});

describe('which way a limit goes', () => {
  it('waits in Run without asking and Auto, and still does not switch', () => {
    const d = resolveLimitAction(input({ unattended: true, order: [{ kind: 'account', profileId: 'work' }] }));
    expect(d).toMatchObject({ action: 'wait', notes: [LIMIT_CONTINUE_COPY.unattended] });
    expect(resolveLimitAction(input({ unattended: true, mode: 'ask' })).action).toBe('ask');
  });
  it('skips an account with no room or no sign-in, and always ends with a wait', () => {
    const d = resolveLimitAction(input({ order: [{ kind: 'account', profileId: 'full' }, { kind: 'account', profileId: 'out' }] }));
    expect(d.action).toBe('wait');
    expect(d.notes).toEqual([LIMIT_CONTINUE_COPY.atLimit('full'), LIMIT_CONTINUE_COPY.notReady('out')]);
    expect(resolveLimitAction(input({ order: [{ kind: 'agent', agent: 'claude' }] }))).toMatchObject({ action: 'agent', profileId: 'work' });
  });
});

describe('a chat at a limit goes on', () => {
  it('a Run without asking chat waits and continues once at the reset', async () => {
    const env = open({ limitSettings: () => ({}) });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.setMode(s.id, 'bypass');
    await env.sessions.send(s.id, { text: '!limit claude soon' });
    await env.limitContinue!.flush();
    expect(env.limitResume!.list()[0]).toMatchObject({ state: 'waiting', source: 'auto' });
    env.tick(63_000);
    expect(env.limitResume!.tick()).toEqual([s.id]);
    await waitFor(() => (texts(env, s.id, 'assistant').includes('echo: Continue') ? true : undefined));
  });

  it('a continue the person ticked is armed again when it hits the limit again, even on Ask', async () => {
    const env = open({ limitSettings: () => ({ limitContinueMode: 'ask' }) });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'hello' });
    env.limitResume!.arm(s.id, env.deps.now() + 1_000);
    env.deps.db.prepare("UPDATE limit_resumes SET state = 'sent', sent_at = ?, tries = 1 WHERE session_id = ?").run(env.deps.now(), s.id);
    await env.sessions.send(s.id, { text: '!limit claude soon' });
    await env.limitContinue!.flush();
    expect(env.limitResume!.list()[0]).toMatchObject({ state: 'waiting', source: 'you', tries: 1 });
  });

  it('moving it by hand sends Continue on the new account, once', async () => {
    const env = open({ limitSettings: () => ({ limitContinueMode: 'ask' }) });
    const work = await env.profiles.create('claude-subscription', 'Work');
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!limit claude' });
    await env.limitContinue!.flush();
    await Promise.all([env.limitContinue!.move(s.id, work.id), env.limitContinue!.move(s.id, work.id)]);
    await env.limitContinue!.flush();
    expect(env.sessions.get(s.id).profileId).toBe(work.id);
    expect(texts(env, s.id, 'user').filter((t) => t === 'Continue')).toHaveLength(1);
  });
});

describe('passing errors', () => {
  it.each([
    'API Error: Repeated 529 Overloaded errors', 'API Error: Connection error.', 'Unable to connect to API', 'API Error: No response from API',
    'Stream idle timeout', 'API Error: Server error mid-response', 'Connection closed mid-response', 'Your computer went to sleep mid-response',
    'Response stalled mid-stream', 'API Error: Server is temporarily limiting requests', 'server_error', 'overloaded',
    "Couldn't reach Codex. Check your connection and send again. (stream closed)", 'Codex is overloaded. (busy)', 'Codex had a server error. (x)',
    "Couldn't reach Grok. Check your connection and send again.", 'Claude process exited unexpectedly', 'Codex stopped unexpectedly (exit 1).',
    'gemini --acp exited (code 1)',
  ])('carries on after %s', (raw) => { expect(isPassingError(raw, undefined, now)).toBe(true); });
  it.each(["You've hit your weekly limit · resets 3:30pm", 'API Error: 401 authentication_error', 'API Error: 400 bad request'])(
    'never after %s', (raw) => { expect(isPassingError(raw, undefined, now)).toBe(false); });

  it('keeps a queued follow-up through the carry-on and sends it after, once', async () => {
    const env = open({ autoReply: false, gemini: true, holdPrefix: '!hold', wireLimit: false });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold the task' });
    await env.sessions.send(s.id, { text: 'after that, do X' });
    env.lastDriver().crash('API Error: 529 overloaded_error');
    expect(env.sessions.passing.isWaiting(s.id)).toBe(true);
    await new Promise((r) => setTimeout(r, 20));
    expect(texts(env, s.id, 'user')).toEqual(['!hold the task']);
    (env.sessions.passing as unknown as { fire(id: string): void }).fire(s.id);
    await waitFor(() => (texts(env, s.id, 'user').some((t) => t.startsWith('Continue')) ? true : undefined));
    env.lastDriver().setStatus({ status: 'done', attention: 'done' });
    await waitFor(() => (texts(env, s.id, 'user').includes('after that, do X') ? true : undefined));
    expect(texts(env, s.id, 'user').map((t) => t.split('\n')[0])).toEqual(['!hold the task', 'Continue', 'after that, do X']);
  });

  it('gives the follow-up back when the carry-on is cancelled, and never retries an agent that ended between turns', async () => {
    const env = open({ autoReply: false, gemini: true, holdPrefix: '!hold', wireLimit: false });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(s.id, { text: '!hold the task' });
    await env.sessions.send(s.id, { text: 'later' });
    env.lastDriver().crash('API Error: 529 overloaded_error');
    env.sessions.passing.drop(s.id);
    expect(env.sessions.messages(s.id, { limit: 20 }).messages.some((m) => m.paused !== undefined)).toBe(true);
    const t = await env.sessions.create({ projectId: env.projectId, kind: 'gemini' });
    await env.sessions.send(t.id, { text: 'quick' });
    env.lastDriver().setStatus({ status: 'done', attention: 'done' });
    env.lastDriver().crash('gemini --acp exited (code 1)');
    expect(env.sessions.passing.isWaiting(t.id)).toBe(false);
  });
});

describe('the Mac stays awake for what is due', () => {
  it('counts what the app will start later, and lets go when nothing is', () => {
    const due = { n: 1 };
    const svc = new KeepAwakeService({ mode: () => undefined, chatsWorking: () => 0, jobsRunning: () => 0, waiting: () => due.n, broadcast: () => undefined, log: () => undefined });
    expect(svc.snapshot()).toMatchObject({ waiting: 1 });
    due.n = 0;
    expect(svc.snapshot().waiting).toBeUndefined();
  });
});
