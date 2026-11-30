import { rmSync } from 'node:fs';
import { afterEach, describe, expect, it } from 'vitest';
import { LIMIT_CONTINUE_COPY } from '@idx/protocol/config-limit-continue';
import type { LimitStep } from '@idx/protocol/config-limit-continue';
import { LimitResumeService } from '../src/sessions/resume-at-reset.js';
import { waitFor } from './helpers.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const labs = { allows: () => true };
const envs: SessionEnv[] = [];

/** A snapshot git dir can gain an object between readdir and rmdir. Retry the tree; the database is already closed. */
async function drop(env: SessionEnv): Promise<void> {
  await env.sessions.stopAll();
  for (let i = 0; i < 6; i++) {
    try {
      if (i === 0) env.cleanup();
      else rmSync(env.root, { recursive: true, force: true });
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code;
      if (code !== 'ENOTEMPTY' || i === 5) throw err;
      await new Promise((r) => setTimeout(r, 40));
    }
  }
}

afterEach(async () => { for (const e of envs.splice(0)) await drop(e); });

function open(extra: Parameters<typeof makeSessionEnv>[0] = {}): SessionEnv {
  const env = makeSessionEnv({ autoReply: true, labs, wireLimit: true, ...extra });
  envs.push(env);
  return env;
}

function titles(env: SessionEnv, id: string): string[] {
  return env.sessions.messages(id, { limit: 80 }).messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'notice' ? [p.title] : [])));
}

function blob(env: SessionEnv, id: string): string {
  return env.sessions.messages(id, { limit: 80 }).messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'text' ? [p.text] : []))).join('\n');
}

describe('a usage limit continues the work', () => {
  it('asks and does not send when the setting is ask', async () => {
    const env = open({ limitSettings: () => ({ limitContinueMode: 'ask' }) });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!limit claude' });
    await env.limitContinue!.flush();
    expect(env.sessions.get(s.id).profileId).toBe('personal');
    expect(titles(env, s.id)).toContain(LIMIT_CONTINUE_COPY.waitingForYou);
    expect(blob(env, s.id)).not.toContain('echo:');
    expect(env.limitResume!.list()).toEqual([]);
  });

  it('skips a pay per use account and continues on the next subscription account', async () => {
    const box: { steps: LimitStep[] } = { steps: [] };
    const env = open({ limitSettings: () => ({ limitContinueMode: 'auto', limitFallbackByProject: { [env.projectId]: box.steps } }) });
    const api = await env.profiles.create('claude-api-key', 'API', { apiKey: 'sk-ant-xxxxxxxxxxxx' });
    const work = await env.profiles.create('claude-subscription', 'Work');
    box.steps = [{ kind: 'account', profileId: api.id }, { kind: 'account', profileId: work.id }];
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!limit claude' });
    await env.limitContinue!.flush();
    expect(env.sessions.get(s.id).profileId).toBe(work.id);
    expect(titles(env, s.id).join('\n')).toContain(LIMIT_CONTINUE_COPY.payPerUse('API'));
    expect(titles(env, s.id)).toContain(LIMIT_CONTINUE_COPY.continued('Work'));
    expect(blob(env, s.id)).toContain('echo: Continue');
  });

  it('arms a wait when automatic and nothing else is listed, then sends once after the real grace', async () => {
    const env = open({ limitSettings: () => ({ limitContinueMode: 'auto' }) });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!limit claude soon' });
    await env.limitContinue!.flush();
    expect(env.limitResume!.list()[0]).toMatchObject({ sessionId: s.id, state: 'waiting' });
    expect(titles(env, s.id).join('\n')).toMatch(/Waiting until/);
    const restarted = new LimitResumeService({
      db: env.deps.db, now: env.deps.now, log: () => undefined,
      session: (id) => { try { return env.sessions.get(id); } catch { return undefined; } },
      pendingApprovals: () => 0, send: () => Promise.resolve(), autoOn: () => false, changed: () => undefined,
    });
    expect(restarted.list()[0]?.state).toBe('waiting');
    env.tick(63_000);
    expect(env.limitResume!.tick()).toEqual([s.id]);
    await waitFor(() => (blob(env, s.id).includes('echo: Continue') ? true : undefined));
    expect(env.limitResume!.tick()).toEqual([]);
  });

  it('ticket 1383: with nothing stored it is automatic (waits for the reset on the same account); a stored ask stays ask', async () => {
    const env = open({ limitSettings: () => ({}) });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!limit claude soon' });
    await env.limitContinue!.flush();
    expect(env.limitResume!.list()[0]).toMatchObject({ sessionId: s.id, state: 'waiting' });
    expect(env.sessions.get(s.id).profileId).toBe('personal');
    const asked = open({ limitSettings: () => ({ limitContinueMode: 'ask' }) });
    const t = await asked.sessions.create({ projectId: asked.projectId, kind: 'claude' });
    await asked.sessions.send(t.id, { text: '!limit claude soon' });
    await asked.limitContinue!.flush();
    expect(asked.limitResume!.list()).toEqual([]);
    expect(titles(asked, t.id)).toContain(LIMIT_CONTINUE_COPY.waitingForYou);
  });

  it('does not wait when the sentence gives no reset time', async () => {
    const env = open({ limitSettings: () => ({ limitContinueMode: 'auto' }) });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!limit claude notime' });
    await env.limitContinue!.flush();
    expect(env.limitResume!.list()).toEqual([]);
    expect(titles(env, s.id)).toContain(LIMIT_CONTINUE_COPY.noTime);
    expect(titles(env, s.id)).toContain(LIMIT_CONTINUE_COPY.waitingForYou);
    expect(blob(env, s.id)).not.toContain('echo:');
  });

  it('lets the second chat ask when the first already took the only fallback account', async () => {
    const box: { steps: LimitStep[] } = { steps: [] };
    const env = open({ limitSettings: () => ({ limitContinueMode: 'auto', limitFallbackByProject: { [env.projectId]: box.steps } }) });
    const work = await env.profiles.create('claude-subscription', 'Work');
    box.steps = [{ kind: 'account', profileId: work.id }];
    const a = await env.sessions.create({ projectId: env.projectId, kind: 'claude', title: 'A' });
    const b = await env.sessions.create({ projectId: env.projectId, kind: 'claude', title: 'B' });
    await env.sessions.send(a.id, { text: '!limit claude' });
    await env.sessions.send(b.id, { text: '!limit claude' });
    await env.limitContinue!.flush();
    expect(env.sessions.get(a.id).profileId).toBe(work.id);
    expect(env.sessions.get(b.id).profileId).toBe('personal');
    expect(titles(env, b.id)).toContain(LIMIT_CONTINUE_COPY.claimed('Work'));
    expect(titles(env, b.id)).toContain(LIMIT_CONTINUE_COPY.waitingForYou);
  });

  it('says a tool was still running and still continues', async () => {
    const box: { steps: LimitStep[] } = { steps: [] };
    const env = open({ limitSettings: () => ({ limitContinueMode: 'auto', limitFallbackByProject: { [env.projectId]: box.steps } }) });
    const work = await env.profiles.create('claude-subscription', 'Work');
    box.steps = [{ kind: 'account', profileId: work.id }];
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: '!limit claude tool' });
    await env.limitContinue!.flush();
    expect(titles(env, s.id)).toContain(LIMIT_CONTINUE_COPY.toolStill);
    expect(blob(env, s.id)).toContain(`echo: Continue\n\n${LIMIT_CONTINUE_COPY.toolStill}`);
    expect(env.sessions.get(s.id).status).not.toBe('working');
  });

  it('notes the parent when a worker hits a limit and leaves the parent account alone', async () => {
    const kids = new Set<string>();
    let parentId = '';
    const box: { steps: LimitStep[] } = { steps: [] };
    const env = open({
      limitSettings: () => ({ limitContinueMode: 'auto', limitFallbackByProject: { [env.projectId]: box.steps } }),
      parentOf: (id) => (kids.has(id) ? { mainId: parentId, task: 'layout' } : undefined),
    });
    const work = await env.profiles.create('claude-subscription', 'Work');
    box.steps = [{ kind: 'account', profileId: work.id }];
    const parent = await env.sessions.create({ projectId: env.projectId, kind: 'claude', title: 'Lead' });
    parentId = parent.id;
    const child = await env.sessions.create({ projectId: env.projectId, kind: 'claude', title: 'Worker' });
    kids.add(child.id);
    await env.sessions.send(child.id, { text: '!limit claude' });
    await env.limitContinue!.flush();
    expect(env.sessions.get(child.id).profileId).toBe(work.id);
    expect(env.sessions.get(parent.id).profileId).toBe('personal');
    expect(titles(env, parent.id)).toContain(LIMIT_CONTINUE_COPY.worker(LIMIT_CONTINUE_COPY.continued('Work')));
  });

  it('does not switch a chat that runs without asking', async () => {
    const box: { steps: LimitStep[] } = { steps: [] };
    const env = open({ limitSettings: () => ({ limitContinueMode: 'auto', limitFallbackByProject: { [env.projectId]: box.steps } }) });
    const work = await env.profiles.create('claude-subscription', 'Work');
    box.steps = [{ kind: 'account', profileId: work.id }];
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.setMode(s.id, 'bypass');
    await env.sessions.send(s.id, { text: '!limit claude' });
    await env.limitContinue!.flush();
    expect(env.sessions.get(s.id).profileId).toBe('personal');
    expect(titles(env, s.id)).toContain(LIMIT_CONTINUE_COPY.unattended);
    expect(titles(env, s.id)).toContain(LIMIT_CONTINUE_COPY.waitingForYou);
  });

  it('does not switch or wait for extra usage', async () => {
    const box: { steps: LimitStep[] } = { steps: [] };
    const env = open({ limitSettings: () => ({ limitContinueMode: 'auto', limitFallbackByProject: { [env.projectId]: box.steps } }) });
    const work = await env.profiles.create('claude-subscription', 'Work');
    box.steps = [{ kind: 'account', profileId: work.id }];
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: "You're out of extra usage" });
    await env.limitContinue!.flush();
    expect(env.sessions.get(s.id).profileId).toBe('personal');
    expect(env.limitResume!.list()).toEqual([]);
    expect(titles(env, s.id).join('\n')).not.toContain('Continued on');
  });

  it('hands the work to another agent and does not quote the limit sentence', async () => {
    const box: { steps: LimitStep[] } = { steps: [] };
    const links: Array<[string, string]> = [];
    const env = open({
      gemini: true,
      linkChats: (parentId, childId) => { links.push([parentId, childId]); },
      limitSettings: () => ({ limitContinueMode: 'auto', limitFallbackByProject: { [env.projectId]: box.steps } }),
    });
    box.steps = [{ kind: 'agent', agent: 'gemini' }];
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    await env.sessions.send(s.id, { text: 'Fix the header spacing' });
    await env.sessions.send(s.id, { text: '!limit claude' });
    await env.limitContinue!.flush();
    const handed = titles(env, s.id).find((t) => t.startsWith('Handed to'));
    expect(handed).toBe(LIMIT_CONTINUE_COPY.handed('Gemini'));
    const link = env.sessions.messages(s.id, { limit: 80 }).messages.flatMap((m) => m.parts).find((p) => p.type === 'notice' && p.linkSessionId);
    expect(link && link.type === 'notice' ? link.linkSessionId : '').not.toBe('');
    const next = link && link.type === 'notice' ? link.linkSessionId! : '';
    expect(env.sessions.get(next).kind).toBe('gemini');
    expect(env.sessions.get(s.id).profileId).toBe('personal');
    const handedText = blob(env, next);
    expect(handedText).toContain(LIMIT_CONTINUE_COPY.handoffLead);
    expect(handedText).toContain('Fix the header spacing');
    expect(handedText).not.toContain("You've hit your");
    // IDX-1497: the new chat is linked to the one it continues (both show "Continued in / from").
    expect(links).toEqual([[s.id, next]]);
  });
});
