import { afterEach, describe, expect, it } from 'vitest';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

let env: SessionEnv;
afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

const notices = (sessionId: string): { title: string; detail?: string }[] => env.sessions.messages(sessionId).messages
  .flatMap((m) => m.parts.filter((p) => p.type === 'notice' && p.title.includes(' by you from ')).map((p) => p as { title: string; detail?: string }));

describe('IDX-1183: every decision a person made is a quiet line in the transcript', () => {
  it('says who decided what, from where and when, is stored (a reload still has it), and is not written for an answer the app made itself', async () => {
    env = makeSessionEnv();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    const d = env.lastDriver();
    d.requestPermission({ id: 'p1', tool: 'Bash', input: { command: 'pnpm test --filter cart\nsecond line' } });
    d.requestPermission({ id: 'p2', tool: 'Bash', input: { command: 'rm -rf build' } });
    d.requestPermission({ id: 'p3', tool: 'Bash', input: { command: 'ls' } });
    await env.sessions.answerPermission(s.id, 'p1', 'allow', { via: 'mac' });
    await env.sessions.answerPermission(s.id, 'p2', 'deny', { via: 'phone', phoneName: "Rahul's iPhone", phonePath: 'tailscale' });
    await env.sessions.answerPermission(s.id, 'p3', 'allow'); // the app's own answer (Bypass, away): no line
    const lines = notices(s.id);
    expect(lines.map((l) => l.title)).toEqual(['Allowed by you from your Mac: pnpm test --filter cart', "Denied by you from Rahul's iPhone through Tailscale: rm -rf build"]);
    expect(lines[0]!.detail).toBeUndefined(); // IDX-1546: the time lives in the record, never as a raw string
    expect(typeof (env.sessions.messages(s.id).messages.flatMap((m) => m.parts).find((p) => p.type === 'notice' && p.decision) as { decision?: { at?: number } } | undefined)?.decision?.at).toBe('number');
  });
});
