import { judgeTool } from '@idx/protocol/approvals';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { HostSettings } from '@idx/protocol/schemas';
import { afterEach, describe, expect, it } from 'vitest';
import { ApprovalService } from '../src/approvals/approval-service.js';
import { answersOnlyCall } from '../src/compare/compare-rules.js';
import type { SessionService } from '../src/sessions/session-service.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/**
 * IDX-1183 (R3-04): a request is answered only by a person's press, or by a rule that person chose. Driven by real events: a real
 * ApprovalService and SessionService, a fake CLI driver raising the request, and the focus reports a renderer sends. Timers are the
 * service's own, stepped by hand, so "nobody touches anything for ten minutes" is exact.
 */
let env: SessionEnv | null = null;
afterEach(async () => { if (env) { await env.sessions.stopAll(); env.cleanup(); env = null; } });

class Clock {
  now = 1_000_000;
  #q: { at: number; fn: () => void; dead: boolean }[] = [];
  set = (fn: () => void, ms: number): unknown => { const t = { at: this.now + ms, fn, dead: false }; this.#q.push(t); return t; };
  clear = (t: unknown): void => { (t as { dead: boolean }).dead = true; };
  advance(ms: number): void {
    const end = this.now + ms;
    for (;;) {
      const next = this.#q.filter((t) => !t.dead && t.at <= end).sort((a, b) => a.at - b.at)[0];
      if (!next) break;
      next.dead = true;
      this.now = next.at;
      next.fn();
    }
    this.now = end;
  }
}

function setup(store: Partial<HostSettings>) {
  const clock = new Clock();
  let sessions: SessionService | null = null;
  const approvals = new ApprovalService({
    now: () => clock.now, log: () => {}, home: '/Users/nobody', file: null,
    settings: { get: () => ({ sandboxCleanupDays: 14, ...store }) as HostSettings },
    session: (id) => { const s = sessions?.get(id); return s ? { cwd: env!.root, mode: s.permissionMode ?? 'ask', projectId: s.projectId } : undefined; },
    // The host's real wiring (start-host `allowOnce`): the rule's words go with the answer.
    allow: (sid, pid, rule) => sessions!.answerPermission(sid, pid, 'allow', rule === undefined ? {} : { rule }),
    timers: { set: clock.set, clear: clock.clear },
  });
  env = makeSessionEnv({ approvals } as never);
  sessions = env.sessions;
  return { approvals, clock };
}

const answered = (d: ReturnType<SessionEnv['lastDriver']>): string[] => d.calls.filter((c) => c.method === 'answerPermission').map((c) => c.args[0] as string);
const flush = (): Promise<void> => new Promise((r) => setTimeout(r, 5));
const lines = (sessionId: string): string[] => env!.sessions.messages(sessionId).messages.flatMap((m) => m.parts).filter((p) => p.type === 'notice').map((p) => (p as { title: string }).title);

const REQUESTS = [['low', 'ls'], ['medium', 'node build.js'], ['high', 'sudo rm -rf /tmp/x']] as const;
type Focus = 'nobody' | 'this chat' | 'another chat' | 'app unfocused';
const FOCUS: Focus[] = ['nobody', 'this chat', 'another chat', 'app unfocused'];
const focus = (a: ApprovalService, f: Focus, sessionId: string): void => {
  if (f === 'this chat') a.setFocus('w1', true, sessionId);
  else if (f === 'another chat') a.setFocus('w1', true, 'some-other-chat');
  else if (f === 'app unfocused') a.setFocus('w1', false, null);
};

describe('IDX-1183: no request is answered without a person, with the default Trust settings', () => {
  for (const mode of ['ask', 'plan'] as const) {
    for (const f of FOCUS) {
      it(`${mode} mode, ${f}: low, medium and high all still wait after 10 minutes`, async () => {
        const { approvals, clock } = setup({});
        const s = await env!.sessions.create({ projectId: env!.projectId, kind: 'claude', permissionMode: mode });
        focus(approvals, f, s.id);
        const d = env!.lastDriver();
        for (const [id, command] of REQUESTS) d.requestPermission({ id, tool: 'Bash', input: { command } });
        await flush();
        clock.advance(10 * 60_000);
        await flush();
        expect(answered(d)).toEqual([]);
        expect(env!.sessions.messages(s.id).pendingPermissions.map((p) => p.id).sort()).toEqual(['high', 'low', 'medium']);
        expect(approvals.entries().map((e) => e.outcome).sort()).toEqual(['asked', 'asked', 'held']);
      });
    }
  }

  it('"If I don’t answer: Never" (stored 0) is never, in every focus state', async () => {
    const { approvals, clock } = setup({ approvalTimeoutSec: 0, approvalCautionWhenAway: true });
    const s = await env!.sessions.create({ projectId: env!.projectId, kind: 'claude', permissionMode: 'ask' });
    const d = env!.lastDriver();
    for (const f of FOCUS) {
      focus(approvals, f, s.id);
      for (const [id, command] of REQUESTS) d.requestPermission({ id: `${id}-${f}`, tool: 'Bash', input: { command } });
      await flush();
      clock.advance(10 * 60_000);
    }
    await flush();
    expect(answered(d)).toEqual([]);
  });
});

describe('IDX-1183: "If I don’t answer" does what its words say', () => {
  it('N s: a low-risk request waits N s whoever is looking, is then allowed, and the transcript names the rule; medium and high wait', async () => {
    const { approvals, clock } = setup({ approvalTimeoutSec: 10 });
    const s = await env!.sessions.create({ projectId: env!.projectId, kind: 'claude', permissionMode: 'ask' });
    const d = env!.lastDriver();
    for (const f of FOCUS) {
      focus(approvals, f, s.id);
      d.requestPermission({ id: `low-${f}`, tool: 'Bash', input: { command: 'ls' } });
      d.requestPermission({ id: `med-${f}`, tool: 'Bash', input: { command: 'node build.js' } });
      d.requestPermission({ id: `high-${f}`, tool: 'Bash', input: { command: 'sudo rm -rf /tmp/x' } });
      await flush();
      clock.advance(9_000);
      await flush();
      expect(answered(d).filter((x) => x.endsWith(f))).toEqual([]); // nobody looking is not a reason to answer early
      clock.advance(1_500);
      await flush();
      expect(answered(d).filter((x) => x.endsWith(f))).toEqual([`low-${f}`]);
    }
    expect(approvals.entries().filter((e) => e.outcome === 'allowed-timeout')).toHaveLength(4);
    expect(approvals.entries().some((e) => e.outcome === 'allowed-away')).toBe(false);
    expect(lines(s.id).filter((t) => t.startsWith('Allowed by your Trust setting'))).toEqual(Array(4).fill('Allowed by your Trust setting “If I don’t answer” (10 s): ls'));
  });

  it('a press before the time is the person’s answer: no timer fires afterwards and the line says "by you"', async () => {
    const { clock } = setup({ approvalTimeoutSec: 10 });
    const s = await env!.sessions.create({ projectId: env!.projectId, kind: 'claude', permissionMode: 'ask' });
    const d = env!.lastDriver();
    d.requestPermission({ id: 'p', tool: 'Bash', input: { command: 'ls' } });
    await flush();
    await env!.sessions.answerPermission(s.id, 'p', 'deny', { via: 'mac' });
    clock.advance(60_000);
    await flush();
    expect(d.calls.filter((c) => c.method === 'answerPermission')).toHaveLength(1);
    expect(lines(s.id)).toEqual(['Denied by you from your Mac: ls']);
  });
});

describe('IDX-1183: answers nobody pressed for say which rule gave them', () => {
  it('another chat answering (Act for me) is named as such, not as the person', async () => {
    setup({});
    const s = await env!.sessions.create({ projectId: env!.projectId, kind: 'claude', permissionMode: 'ask' });
    env!.lastDriver().requestPermission({ id: 'p', tool: 'Bash', input: { command: 'ls' } });
    await flush();
    await env!.sessions.answerPermission(s.id, 'p', 'allow', { via: 'agent' });
    expect(lines(s.id)).toEqual(['Allowed by another chat (Act for me): ls']);
  });

  it('Bypass: a risky kind that runs writes its Bypass line; a held kind waits for a person', async () => {
    setup({ approvalBypassHeld: ['system'] });
    const s = await env!.sessions.create({ projectId: env!.projectId, kind: 'claude', permissionMode: 'bypass' });
    const d = env!.lastDriver();
    d.requestPermission({ id: 'held', tool: 'Bash', input: { command: 'sudo true' } });
    d.requestPermission({ id: 'plan', tool: 'ExitPlanMode', input: { plan: 'do it' } });
    await flush();
    expect(answered(d)).toEqual(['plan']);
    expect(lines(s.id).some((t) => /Run without asking/.test(t))).toBe(true);
    expect(env!.sessions.messages(s.id).pendingPermissions.map((p) => p.id)).toEqual(['held']);
  });

  it('an answers-only run allows a safe read and refuses a write, even in Run without asking, and the decision line names the rule', async () => {
    env = makeSessionEnv({
      answersOnly: (_id, tool, input) => answersOnlyCall(judgeTool(tool, input, { cwd: env!.root, home: env!.root })),
    });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', permissionMode: 'bypass' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'read', tool: 'Bash', input: { command: 'ls -la' } });
    d.requestPermission({ id: 'write', tool: 'Write', input: { file_path: 'a.txt', content: 'x' } });
    d.requestPermission({ id: 'q', tool: 'AskUserQuestion', input: { questions: [] }, isQuestion: true });
    await flush();
    expect(answered(d).sort()).toEqual(['read', 'write']);
    expect(env.sessions.messages(s.id).pendingPermissions.map((p) => p.id)).toEqual(['q']);
    expect(lines(s.id)).toEqual([
      `Allowed by ${TRY_N_WAYS.copy.answersOnlyRule}: ls -la`,
      `Denied by ${TRY_N_WAYS.copy.answersOnlyRule}: Write a.txt`,
    ]);
    const text = env.sessions.messages(s.id).messages.flatMap((m) => m.parts).flatMap((p) => p.type === 'text' ? [p.text] : []);
    expect(text).toContain(TRY_N_WAYS.copy.writeRefused);
  });
});
