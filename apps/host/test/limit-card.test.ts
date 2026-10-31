import { afterEach, describe, expect, it } from 'vitest';
import { LABS, LIMIT_CARD } from '@idx/protocol/config';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-728: a driver failure that means "a limit was reached" leaves one `limit` notice (the limit card reads it); nothing else does. */
const envs: SessionEnv[] = [];
let env: SessionEnv;
afterEach(async () => { for (const e of envs.splice(0)) { await e.sessions.stopAll(); e.cleanup(); } });

const on: { allows(id: string): boolean } = { allows: (id: string) => id === LIMIT_CARD.labId };
const off: { allows(id: string): boolean } = { allows: () => false };

async function chatAs(kind: 'gemini' | 'grok' | 'cursor', labs: { allows(id: string): boolean }) {
  env = makeSessionEnv({ labs });
  envs.push(env);
  const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
  env.deps.db.prepare('UPDATE sessions SET kind = ? WHERE id = ?').run(kind, s.id);
  return { s, d: env.lastDriver() };
}
const limitNotes = (id: string) => env.sessions.messages(id, { limit: 50 }).messages.flatMap((m) => m.parts.filter((p) => p.type === 'notice' && p.kind === 'limit'));

describe('limit card: the host note (IDX-728)', () => {
  it('is registered, ships On, and every kind it reads has a code list', () => {
    const row = LABS.features.find((f) => f.id === LIMIT_CARD.labId);
    expect(row).toMatchObject({ name: 'Limit card', ships: 'on' });
    expect(Object.keys(LIMIT_CARD.codes).sort()).toEqual(['cursor', 'gemini', 'grok']);
  });

  it.each([['gemini', 'quota'], ['grok', 'quota'], ['cursor', 'rate_limit'], ['cursor', 'plan_blocked']] as const)('%s + %s writes one rejected limit note with no invented reset time', async (kind, code) => {
    const { s, d } = await chatAs(kind, on);
    d.crash('Quota exceeded for this account', code);
    const notes = limitNotes(s.id);
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ kind: 'limit', title: LIMIT_CARD.noticeTitle, limitStatus: 'rejected', detail: 'Quota exceeded for this account' });
    expect(notes[0]).not.toHaveProperty('resetsAt');
  });

  it('writes nothing for other failures, other codes, a code of another CLI, or with the switch Off', async () => {
    const a = await chatAs('gemini', on);
    a.d.crash('Network error', 'network');
    a.d.crash('boom');
    a.d.crash('rate', 'rate_limit'); // Cursor's code, not Gemini's
    expect(limitNotes(a.s.id)).toHaveLength(0);
    const b = await chatAs('grok', off);
    b.d.crash('429', 'quota');
    expect(limitNotes(b.s.id)).toHaveLength(0);
  });

  it('keeps only the first 300 characters of the CLI words', async () => {
    const { s, d } = await chatAs('grok', on);
    d.crash('x'.repeat(900), 'quota');
    expect((limitNotes(s.id)[0] as { detail: string }).detail).toHaveLength(LIMIT_CARD.detailChars);
  });
});
