import { describe, expect, it } from 'vitest';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Attention, Permission, Session } from '@idx/protocol/schemas';
import { activityOf, attentionLoad, firstPending, inboxV2Of, nextWaiting, riskKind, swipeApprovable, swipeDecision, needsSwipeRight, needsSwipeLeft, elapsedText } from '../src/index.ts';

const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: id, status: 'idle', archived: false, lastEventAt: 1, ...over } as unknown as Session);
const attn = (sessionId: string, kind: Attention['kind'], since: number): Attention => ({ sessionId, projectId: 'p', kind, since } as unknown as Attention);
const perm = (over: Partial<Permission> = {}): Permission => ({ id: 'q', sessionId: 's', tool: 'Bash', input: {}, ts: 1, ...over } as Permission);

describe('risk and swipe approval', () => {
  it('maps the Mac verdict to low / medium / high', () => {
    expect(riskKind(perm({ risk: { level: 'safe', reason: '' } }))).toBe('low');
    expect(riskKind(perm({ risk: { level: 'caution', reason: '' } }))).toBe('medium');
    expect(riskKind(perm({ risk: { level: 'serious', reason: '' } }))).toBe('high');
    expect(riskKind(perm())).toBe('unknown');
    expect(riskKind(undefined)).toBe('unknown');
  });
  it('a question, a plan and a held request read as such, and held is high', () => {
    expect(riskKind(perm({ isQuestion: true }))).toBe('question');
    expect(riskKind(perm({ tool: 'ExitPlanMode' }))).toBe('plan');
    expect(riskKind(perm({ held: { reason: 'r', label: 'l', key: 'k' } }))).toBe('high');
  });
  it('a swipe never approves: right is Later, left and a short drag are nothing', () => {
    for (const dx of [-400, -64, -1, 0, 63]) expect(swipeDecision(dx, 64)).toBeNull();
    expect(swipeDecision(64, 64)).toBe('later');
    expect(swipeDecision(200, 64)).toBe('later');
    expect(swipeDecision(200, 0)).toBeNull();
  });
  it('only a low or medium plain request may offer Allow on the row (a swipe still must not call it)', () => {
    expect(swipeApprovable(perm({ risk: { level: 'safe', reason: '' } }))).toBe(true);
    expect(swipeApprovable(perm({ risk: { level: 'caution', reason: '' } }))).toBe(true);
    for (const p of [
      perm({ risk: { level: 'serious', reason: '' } }), perm(), undefined, perm({ isQuestion: true, risk: { level: 'safe', reason: '' } }),
      perm({ tool: 'ExitPlanMode', risk: { level: 'safe', reason: '' } }), perm({ risk: { level: 'safe', reason: '' }, held: { reason: 'r', label: 'l', key: 'k' } }),
      perm({ risk: { level: 'safe', reason: '' }, resolvedAs: 'allow' as never }),
    ]) expect(swipeApprovable(p)).toBe(false);
  });
  it('the oldest unresolved request is first', () => {
    expect(firstPending([perm({ id: 'b', ts: 5 }), perm({ id: 'a', ts: 2 }), perm({ id: 'c', ts: 1, resolvedAs: 'allow' as never })])?.id).toBe('a');
  });
});

describe('Inbox v2 sections', () => {
  const now = 10 * PHONE_V2.doneWindowMs;
  it('splits Needs you / Running / Done, and leaves old chats out of Done', () => {
    const sessions = {
      n: session('n', { status: 'needs_you', lastEventAt: now - 1 }),
      r: session('r', { status: 'working', lastEventAt: now - 2 }),
      d: session('d', { lastEventAt: now - 3 }),
      e: session('e', { status: 'error', lastEventAt: now - 4 }),
      old: session('old', { lastEventAt: now - PHONE_V2.doneWindowMs - 1 }),
    };
    const v = inboxV2Of({ sessions, attention: [attn('n', 'permission', 1)], projects: [], snoozes: [] }, now);
    expect(v.needsYou.map((x) => x.session.id)).toEqual(['n']);
    expect(v.running.map((x) => x.session.id)).toEqual(['r']);
    expect(v.done.map((x) => x.session.id)).toEqual(['d', 'e']);
    expect(v.done[1]!.failed).toBe(true);
  });
  it('caps Done and counts the rest', () => {
    const sessions = Object.fromEntries(Array.from({ length: 12 }, (_, i) => [`s${i}`, session(`s${i}`, { lastEventAt: 100 + i })]));
    const v = inboxV2Of({ sessions, attention: [], projects: [], snoozes: [] }, 200, 5);
    expect(v.done).toHaveLength(5);
    expect(v.doneMore).toBe(7);
  });
  it('failing checks, an unread reply, a failed send and an offline Mac all count, and the empty line is only for a true zero', () => {
    const sessions = { d: session('d', { lastEventAt: now - 3 }) };
    const quiet = attentionLoad({ sessions, attention: [attn('d', 'done', 2)], projects: [], snoozes: [] }, { failingChecks: new Set(['d']) });
    expect(quiet.rows.map((r) => r.why)).toEqual(['checks']);
    expect(quiet.count).toBe(1);
    const send = attentionLoad({ sessions, attention: [], projects: [], snoozes: [] }, { failedSends: new Set(['d']) });
    expect(send.rows[0]?.why).toBe('send');
    const offline = attentionLoad({ sessions: {}, attention: [], projects: [], snoozes: [] }, { macOffline: true });
    expect(offline.rows).toEqual([]);
    expect(offline.count).toBe(1);
    expect(attentionLoad({ sessions: {}, attention: [], projects: [], snoozes: [] }).count).toBe(0);
    const v = inboxV2Of({ sessions, attention: [attn('d', 'done', 2)], projects: [], snoozes: [] }, now, undefined, { failingChecks: new Set(['d']) });
    expect(v.needsYou.map((r) => r.session.id)).toEqual(['d']);
    expect(v.done).toEqual([]);
  });
  it('a snoozed working chat is not Running', () => {
    const v = inboxV2Of({ sessions: { z: session('z', { status: 'working', lastEventAt: 5 }) }, attention: [], projects: [], snoozes: [{ sessionId: 'z', projectId: 'p', wakeAt: null, since: 1 } as never] }, 10);
    expect(v.running).toHaveLength(0);
    expect(v.putAway).toHaveLength(1);
  });
});

describe('Activity feed', () => {
  it('lists attention items and the other chats, newest first, one row per chat', () => {
    const sessions = { a: session('a', { lastEventAt: 3 }), b: session('b', { status: 'working', lastEventAt: 9 }), c: session('c', { archived: true }) };
    const ev = activityOf({ sessions, attention: [attn('a', 'permission', 7), attn('c', 'done', 8)] });
    expect(ev.map((e) => [e.sessionId, e.kind])).toEqual([['b', 'working'], ['a', 'needs']]);
  });
});

import type { Project } from '@idx/protocol/schemas';
import type { SessionSearchHit } from '@idx/protocol/schemas';
import { chatState, filterHits, projectRows, searchLocal, splitSnippet } from '../src/index.ts';

const DAY = 86_400_000;
const proj = (id: string, over: Partial<Project> = {}): Project => ({ id, name: id, path: `/x/${id}`, kind: 'folder', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false, ...over } as unknown as Project);
const hit = (over: Partial<SessionSearchHit>): SessionSearchHit => ({ sessionId: 'a', projectId: 'idx', messageId: 'm', role: 'assistant', ts: 100, snippet: 'the pairing code', matchStart: 4, matchLength: 7, matches: [[4, 7]], cli: 'claude', ...over } as SessionSearchHit);

describe('Projects tab', () => {
  it('counts needs you and running per project, pins first, rest by last activity', () => {
    const sessions = { a: session('a', { projectId: 'x', status: 'needs_you', lastEventAt: 50 }), b: session('b', { projectId: 'x', status: 'working', lastEventAt: 60 }), c: session('c', { projectId: 'y', lastEventAt: 90 }) };
    const r = projectRows({ projects: [proj('x'), proj('y'), proj('z', { pinned: true, pinRank: 1 }), proj('q', { quick: true }), proj('gone', { archived: true })], sessions, attention: [attn('a', 'permission', 1)] });
    expect(r.pinned.map((x) => x.project.id)).toEqual(['z']);
    expect(r.rest.map((x) => x.project.id)).toEqual(['y', 'x']);
    const x = r.rest.find((q) => q.project.id === 'x')!;
    expect([x.needs, x.running, x.chats]).toEqual([1, 1, 2]);
  });
});

describe('Search', () => {
  const s = {
    projects: [proj('idx'), proj('idx-site')],
    sessions: { a: session('a', { title: 'Phone v2 compat', projectId: 'idx', status: 'needs_you', lastEventAt: 10 * DAY }), b: session('b', { title: 'Pairing fix', projectId: 'videx', kind: 'gemini' as never, model: 'gemini-flash', lastEventAt: 5 * DAY }), c: session('c', { title: 'old pairing', projectId: 'idx', lastEventAt: DAY }) },
    attention: [attn('a', 'permission', 1)],
  };
  const now = 10 * DAY;
  it('matches chat titles and project names on the phone, case-insensitively', () => {
    expect(searchLocal('PAIR', s, {}, now).chats.map((x) => x.id)).toEqual(['b', 'c']);
    expect(searchLocal('idx', s, {}, now).projects.map((x) => x.project.id)).toEqual(['idx', 'idx-site']);
    expect(searchLocal('  ', s, {}, now)).toEqual({ chats: [], projects: [] });
  });
  it('filters by CLI, project, state and date', () => {
    expect(searchLocal('pair', s, { cli: 'gemini' }, now).chats.map((x) => x.id)).toEqual(['b']);
    expect(searchLocal('pair', s, { projectId: 'idx' }, now).chats.map((x) => x.id)).toEqual(['c']);
    expect(searchLocal('', s, {}, now).chats).toEqual([]);
    expect(searchLocal('phone', s, { state: 'needs' }, now).chats.map((x) => x.id)).toEqual(['a']);
    expect(searchLocal('pair', s, { days: 7 }, now).chats.map((x) => x.id)).toEqual(['b']);
    expect(searchLocal('idx', s, { cli: 'claude' }, now).projects).toEqual([]);
    expect(searchLocal('gemini', s, {}, now).chats.map((x) => x.id)).toEqual(['b']);
    expect(searchLocal('flash', s, {}, now).chats.map((x) => x.id)).toEqual(['b']);
  });
  it('chatState: an urgent item or needs_you wins, error is stopped', () => {
    expect(chatState(session('x', { status: 'error' }), new Set())).toBe('stopped');
    expect(chatState(session('x'), new Set(['x']))).toBe('needs');
    expect(chatState(session('x', { status: 'working' }), new Set())).toBe('running');
  });
  it('message hits: drops chats started elsewhere and unknown or archived chats, applies filters', () => {
    const hits = [hit({}), hit({ messageId: 'o', outside: { cli: 'claude', nativeId: 'n', title: 't' } as never }), hit({ messageId: 'u', sessionId: 'nope' }), hit({ messageId: 'g', sessionId: 'b', cli: 'gemini', projectId: 'videx' })];
    expect(filterHits(hits, s, {}, now).map((h) => h.messageId)).toEqual(['m', 'g']);
    expect(filterHits(hits, s, { cli: 'gemini' }, now).map((h) => h.messageId)).toEqual(['g']);
    expect(filterHits(hits, s, { projectId: 'idx' }, now).map((h) => h.messageId)).toEqual(['m']);
  });
  it('splits a snippet around its match without running past the end', () => {
    expect(splitSnippet(hit({}))).toEqual(['the ', 'pairing', ' code']);
    expect(splitSnippet(hit({ snippet: 'ab', matchStart: 1, matchLength: 9 }))).toEqual(['a', 'b', '']);
  });
});

describe('nextWaiting (answer one, see the next)', () => {
  const base = { projects: [], snoozes: [] as { sessionId: string; wakeAt: number | null }[] };
  const sessions = Object.fromEntries(['a', 'b', 'c', 'd'].map((id) => [id, session(id)]));
  const attention = [attn('a', 'permission', 1), attn('b', 'permission', 2), attn('c', 'question', 3), attn('d', 'done', 4)];
  it('is the newest other chat that waits, with how many more wait behind it', () => {
    const n = nextWaiting({ ...base, sessions, attention } as never, 'a');
    expect(n?.row.session.id).toBe('c');
    expect(n?.others).toBe(1);
  });
  it('never offers the chat you are in, a chat put away with Later, or a finished reply', () => {
    const n = nextWaiting({ ...base, snoozes: [{ sessionId: 'b', wakeAt: null }], sessions, attention } as never, 'a');
    expect(n?.row.session.id).toBe('c');
    expect(n?.others).toBe(0);
  });
  it('is null when nothing else waits', () => {
    expect(nextWaiting({ ...base, sessions, attention: [attn('a', 'permission', 1), attn('d', 'done', 2)] } as never, 'a')).toBeNull();
  });
});

describe('swipes on a needs-you card (IDX-1247)', () => {
  const p = (over: Record<string, unknown> = {}) => ({ id: 'p', sessionId: 'a', tool: 'Bash', input: { command: 'ls' }, ts: 1, risk: { level: 'safe', reason: 'x' }, ...over }) as never;
  it('a right swipe allows only a Low request; Medium confirms; High, held, questions and plans never allow', () => {
    expect(needsSwipeRight(p(), 'allow')).toBe('allow');
    expect(needsSwipeRight(p({ risk: { level: 'caution', reason: 'x' } }), 'allow')).toBe('confirm');
    expect(needsSwipeRight(p({ input: { command: 'rm -rf /' } }), 'allow')).toBe('confirm');
    expect(needsSwipeRight(p({ risk: { level: 'serious', reason: 'x' } }), 'review')).toBe('review');
    expect(needsSwipeRight(p({ held: { reason: 'r', label: 'l', key: 'k' } }), 'allow')).toBe('review');
    expect(needsSwipeRight(p({ isQuestion: true }), 'answer')).toBe('answer');
    expect(needsSwipeRight(undefined, 'checking')).toBeNull();
  });
  it('a left swipe is Deny for a tool request only', () => {
    expect(needsSwipeLeft(p())).toBe('deny');
    expect(needsSwipeLeft(p({ risk: { level: 'serious', reason: 'x' } }))).toBe('deny');
    expect(needsSwipeLeft(p({ isQuestion: true }))).toBeNull();
    expect(needsSwipeLeft(p({ tool: 'ExitPlanMode' }))).toBeNull();
    expect(needsSwipeLeft(undefined)).toBeNull();
  });
  it('elapsedText ticks in seconds, then minutes', () => {
    expect([0, 42_000, 72_000, 16 * 60_000, 3_900_000].map(elapsedText)).toEqual(['0s', '42s', '1m 12s', '16m', '1h 05m']);
  });
});
