import { describe, expect, it } from 'vitest';
import type { Attention, PrInfo, Session } from '@idx/protocol/schemas';
import { changeTotals, failingCheckIds, modelLabel, phoneCard, resultTotals, waitingLoad } from '../src/index.ts';

const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: id, status: 'idle', archived: false, lastEventAt: 1, ...over } as unknown as Session);
const attn = (sessionId: string, kind: Attention['kind'], since: number): Attention => ({ sessionId, projectId: 'p', kind, since } as unknown as Attention);

describe('waitingLoad: nothing needs you only when nothing is waiting', () => {
  const s = { sessions: { a: session('a'), b: session('b'), c: session('c'), d: session('d', { archived: true }) }, attention: [attn('a', 'permission', 1), attn('b', 'done', 2), attn('d', 'done', 3)], projects: [], snoozes: [] };
  it('counts a request, an unread reply and failing checks once per chat, and never an archived chat', () => {
    const load = waitingLoad(s, { failingChecks: new Set(['c', 'a']) });
    expect(load.rows.map((r) => r.session.id)).toEqual(['a']);
    expect(load.extras.map((e) => [e.session.id, e.why]).sort()).toEqual([['b', 'reply'], ['c', 'checks']]);
    expect(load.count).toBe(3);
  });
  it('is zero only when nothing waits', () => {
    expect(waitingLoad({ ...s, attention: [] }).count).toBe(0);
  });
  it('a snoozed chat with failing checks is not counted', () => {
    expect(waitingLoad({ ...s, snoozes: [{ sessionId: 'c', projectId: 'p', wakeAt: null, since: 1 }] }, { failingChecks: new Set(['c']) }).extras.map((e) => e.session.id)).not.toContain('c');
  });
  it('reads failing checks from the pull request state', () => {
    const pr = { number: 1, state: 'OPEN', checks: 'failing', draft: false, url: 'u' } as unknown as PrInfo;
    expect([...failingCheckIds({ a: { pr, checks: [] }, b: { pr: null, checks: [] } })]).toEqual(['a']);
  });
});

describe('one change total', () => {
  const list = [{ path: 'a', add: 6, del: 2 }, { path: 'b', add: 4, del: 1 }];
  it('adds up the file rows', () => expect(changeTotals(list)).toEqual({ add: 10, del: 3 }));
  it('the card, the result and the Changes header agree even when the host total is off', () => {
    const files = { count: 2, add: 12, del: 3, list, diff: true };
    expect(resultTotals(files)).toEqual({ add: 10, del: 3 });
    const card = phoneCard({ files } as never)!;
    expect([card.add, card.del]).toEqual([10, 3]);
  });
  it('a list cut short keeps the host total', () => {
    expect(resultTotals({ count: 5, add: 40, del: 9, list })).toEqual({ add: 40, del: 9 });
  });
});

describe('one model format', () => {
  it('uses the Mac display name, capitalises a bare alias, and calls the default the default', () => {
    expect(modelLabel('opus', { opus: 'Opus 5.5' }, 'Default model').full).toBe('Opus 5.5');
    expect(modelLabel('opus', {}, 'Default model').full).toBe('Opus');
    expect(modelLabel('default', {}, 'Default model').full).toBe('Default model');
    expect(modelLabel(undefined, {}, 'Default model').full).toBe('Default model');
    expect(modelLabel('gemini-2.5-pro', {}, 'Default model').full).toBe('gemini-2.5-pro');
  });
});
