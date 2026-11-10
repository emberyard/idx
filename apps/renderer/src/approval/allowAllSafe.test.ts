import { describe, expect, it } from 'vitest';
import type { IdxState } from '../store/store';
import { createIdxStore } from '../store/store';
import { makeAttention, makePermission, makeSession } from '../test/fixtures';
import { isSafePermission, safeRequests } from './allowAllSafe';

const safe = { level: 'safe' as const, reason: 'Only reads files' };
const stateOf = (over: Partial<IdxState>): IdxState => createIdxStore('w1', over).getState();
const one = (p: Parameters<typeof makePermission>[0], session: Parameters<typeof makeSession>[0] = {}): IdxState =>
  stateOf({ sessions: { s1: makeSession({ id: 's1', ...session }) }, permissions: { s1: [makePermission({ id: 'p1', sessionId: 's1', ts: 10, ...p })] } });
const ids = (s: IdxState): string[] => safeRequests(s).map((p) => p.id);

describe('IDX-1163 safeRequests: exactly "Low risk" and nothing wider', () => {
  it('lists a request the judge rated safe', () => {
    expect(ids(one({ risk: safe }))).toEqual(['p1']);
  });

  it('never lists Medium (caution)', () => {
    expect(ids(one({ risk: { level: 'caution', reason: 'Edits files' } }))).toEqual([]);
  });

  it('never lists High (serious)', () => {
    expect(ids(one({ risk: { level: 'serious', reason: 'Deletes files' } }))).toEqual([]);
  });

  it('never lists a request with no risk rating, even a harmless-looking command', () => {
    expect(ids(one({ input: { command: 'ls' } }))).toEqual([]);
  });

  it('never lists a request held by Bypass, even if rated safe', () => {
    expect(ids(one({ risk: safe, held: { reason: 'publishes', label: 'Publish', key: 'publish:npm publish' } }))).toEqual([]);
  });

  it('never lists a rated-safe command that cannot be undone (hard reset, forced push)', () => {
    expect(ids(one({ risk: safe, input: { command: 'git reset --hard HEAD~3' } }))).toEqual([]);
    expect(ids(one({ risk: safe, input: { command: ['git', 'push', '--force', 'origin', 'main'].join(' ') } }))).toEqual([]);
  });

  it('never lists a question, a plan or a form, even if they carry a safe rating', () => {
    expect(ids(one({ risk: safe, tool: 'AskUserQuestion', isQuestion: true, input: { questions: [] } }))).toEqual([]);
    expect(ids(one({ risk: safe, isQuestion: true }))).toEqual([]);
    expect(ids(one({ risk: safe, tool: 'ExitPlanMode', input: { plan: 'x' } }))).toEqual([]);
    expect(ids(one({ risk: safe, elicitation: { serverName: 'm', message: 'x', mode: 'form', requestedSchema: {} } as never }))).toEqual([]);
  });

  it('never lists a request of a stopped chat (its process is gone)', () => {
    const s = { ...one({ risk: safe }), liveKnown: true, live: {} } as IdxState;
    expect(ids(s)).toEqual([]);
  });

  it('lists it when the chat is known to be running', () => {
    const s = { ...one({ risk: safe }), liveKnown: true, live: { s1: true } } as IdxState;
    expect(ids(s)).toEqual(['p1']);
  });

  it('never lists a request of a chat held by a terminal', () => {
    expect(ids(one({ risk: safe }, { handoff: { since: 1 } }))).toEqual([]);
  });

  it('never lists a chat that waits on an error', () => {
    const s = { ...one({ risk: safe }), attention: [makeAttention({ sessionId: 's1', kind: 'error', since: 20 })] } as IdxState;
    expect(ids(s)).toEqual([]);
  });

  it('never lists a request that is already answered', () => {
    expect(ids(one({ risk: safe, resolvedAs: 'allow' } as never))).toEqual([]);
  });

  it('newest request per chat only: a newer Medium hides an older safe one', () => {
    const s = stateOf({
      sessions: { s1: makeSession({ id: 's1' }) },
      permissions: { s1: [makePermission({ id: 'old', sessionId: 's1', ts: 1, risk: safe }), makePermission({ id: 'new', sessionId: 's1', ts: 2, risk: { level: 'caution', reason: 'r' } })] },
    });
    expect(ids(s)).toEqual([]);
  });

  it('newest request per chat only: a newer safe one is listed alone, the older one is not', () => {
    const s = stateOf({
      sessions: { s1: makeSession({ id: 's1' }) },
      permissions: { s1: [makePermission({ id: 'old', sessionId: 's1', ts: 1, risk: safe }), makePermission({ id: 'new', sessionId: 's1', ts: 2, risk: safe })] },
    });
    expect(ids(s)).toEqual(['new']);
  });

  it('mixed board: only the Low risk chats are listed, oldest waiting first', () => {
    const mk = (id: string, ts: number, risk?: { level: 'safe' | 'caution' | 'serious'; reason: string }) => makePermission({ id: `p-${id}`, sessionId: id, ts, ...(risk ? { risk } : {}) });
    const s = stateOf({
      sessions: Object.fromEntries(['a', 'b', 'c', 'd', 'e'].map((id) => [id, makeSession({ id })])),
      permissions: {
        a: [mk('a', 50, safe)], b: [mk('b', 10, safe)], c: [mk('c', 20, { level: 'caution', reason: 'r' })], d: [mk('d', 30, { level: 'serious', reason: 'r' })], e: [mk('e', 40)],
      },
    });
    expect(ids(s)).toEqual(['p-b', 'p-a']);
  });

  it('isSafePermission applies the same rule to one request by itself', () => {
    const s = one({ risk: safe });
    expect(isSafePermission(s, s.permissions['s1']![0]!)).toBe(true);
    const m = one({ risk: { level: 'caution', reason: 'r' } });
    expect(isSafePermission(m, m.permissions['s1']![0]!)).toBe(false);
  });
});
