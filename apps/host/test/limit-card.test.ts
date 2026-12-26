import { afterEach, describe, expect, it } from 'vitest';
import { LABS, LIMIT_CARD, finishedLab } from '@idx/protocol/config';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-728: a driver failure that means "a limit was reached" leaves one `limit` notice (the limit card reads it); nothing else does. */
const envs: SessionEnv[] = [];
let env: SessionEnv;
afterEach(async () => { for (const e of envs.splice(0)) { await e.sessions.stopAll(); e.cleanup(); } });

const on: { allows(id: string): boolean } = { allows: (id: string) => id === LIMIT_CARD.labId };

async function chatAs(kind: 'gemini' | 'grok' | 'cursor' | 'kimi' | 'opencode' | 'dsh', labs: { allows(id: string): boolean }) {
  env = makeSessionEnv({ labs });
  envs.push(env);
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  env.deps.db.prepare('UPDATE sessions SET kind = ? WHERE id = ?').run(kind, s.id);
  return { s, d: env.lastDriver() };
}
const limitNotes = (id: string) => env.sessions.messages(id, { limit: 50 }).messages.flatMap((m) => m.parts.filter((p) => p.type === 'notice' && p.kind === 'limit'));

describe('limit card: the host note (IDX-728)', () => {
  it('is finished (always on, not a Labs switch), and every kind it reads has a code list', () => {
    expect(finishedLab(LIMIT_CARD.labId)).toBe(true);
    expect(LABS.features.find((f) => f.id === LIMIT_CARD.labId)).toBeUndefined();
    expect(Object.keys(LIMIT_CARD.codes).sort()).toEqual(['codex', 'cursor', 'dsh', 'gemini', 'grok', 'kimi']);
    // IDX-1269: every chat-view agent but Claude (which writes its own note from rate_limit_event) has a list; none is silently missing.
    for (const kind of ['codex', 'gemini', 'grok', 'cursor', 'kimi', 'dsh']) expect(LIMIT_CARD.codes[kind]?.length, kind).toBeGreaterThan(0);
  });

  it.each([['gemini', 'quota'], ['grok', 'quota'], ['cursor', 'rate_limit'], ['cursor', 'plan_blocked'], ['kimi', 'rate_limit'], ['dsh', 'rate_limit']] as const)('%s + %s writes one rejected limit note with no invented reset time', async (kind, code) => {
    const { s, d } = await chatAs(kind, on);
    d.crash('Quota exceeded for this account', code);
    const notes = limitNotes(s.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'limit', title: LIMIT_CARD.noticeTitle, limitStatus: 'rejected', detail: 'Quota exceeded for this account' });
    expect(notes[0]).not.toHaveProperty('resetsAt');
  });

  it('IDX-1858: opencode is billed per token, so its rate_limit failure is an ordinary error and no plan-limit note', async () => {
    const { s, d } = await chatAs('opencode', on);
    d.crash('Payment Required: Insufficient USD or Diem balance', 'rate_limit');
    expect(limitNotes(s.id)).toHaveLength(0);
  });

  it('writes nothing for other failures, other codes, or a code of another CLI', async () => {
    const a = await chatAs('gemini', on);
    a.d.crash('Network error', 'network');
    a.d.crash('boom');
    a.d.crash('rate', 'rate_limit'); // Cursor's code, not Gemini's
    expect(limitNotes(a.s.id)).toHaveLength(0);
  });

  it('keeps only the first 300 characters of the CLI words', async () => {
    const { s, d } = await chatAs('grok', on);
    d.crash('x'.repeat(900), 'quota');
    expect((limitNotes(s.id)[0] as { detail: string }).detail).toHaveLength(LIMIT_CARD.detailChars);
  });
});

describe('limit card: one notice per turn (IDX-1822)', () => {
  it('a rejected notice is still found past many later rows of the same turn, and not across a new user message', async () => {
    env = makeSessionEnv({ labs: on });
    envs.push(env);
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    let ts = 1000;
    const row = (id: string, role: 'user' | 'system' | 'assistant', part: Record<string, unknown>) => env.sessions.addRow(s.id, { id, sessionId: s.id, role, ts: (ts += 10), parts: [part] } as never);
    const peek = () => (env.sessions as unknown as { recentRejectedLimit(id: string): boolean }).recentRejectedLimit(s.id);
    row('u1', 'user', { type: 'text', text: 'do it' });
    row('n1', 'system', { type: 'notice', kind: 'limit', title: 'Usage limit reached', detail: 'x', tone: 'warning', limitStatus: 'rejected' });
    for (let i = 0; i < 5; i++) row(`c${i}`, 'system', { type: 'notice', kind: 'info', title: `later ${i}`, detail: '', tone: 'info' });
    expect(peek()).toBe(true);
    // A tool result (role user) and a sub-agent row are not a new person prompt.
    row('t1', 'user', { type: 'tool_result', id: 'x', output: 'ok', isError: false });
    env.sessions.addRow(s.id, { id: 'sub1', sessionId: s.id, role: 'user', ts: (ts += 10), parentToolUseId: 'tu', parts: [{ type: 'text', text: 'sub' }] } as never);
    expect(peek()).toBe(true);
    row('u2', 'user', { type: 'text', text: 'again' });
    expect(peek()).toBe(false);
  });
});
