import { describe, expect, it } from 'vitest';
import { PHONE_V2 } from '@idx/protocol/config-phone-v2';
import type { Attention, Permission, Session } from '@idx/protocol/schemas';
import { activityOf, firstPending, inboxV2Of, riskKind, swipeApprovable } from '../src/index.ts';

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
  it('only a low or medium plain request may be allowed by a swipe', () => {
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
