import { describe, expect, it } from 'vitest';
import { DAY_MS, TUCK_AWAY } from '#config';
import { makeAttention, makeSession } from '../test/fixtures';
import { chatSections } from './selectors';
import { chatTucked, projectTucked, tuckClock, tuckMsOf, type TuckKeep } from './tuckAway';

const now = 1_800_000_000_000;
const rule = { afterMs: DAY_MS, now };
const none: TuckKeep = { waiting: new Set(), unread: new Set(), flagged: new Set(), snoozed: new Set(), front: new Set() };
const chat = (id: string, idleMs: number, extra: object = {}) => makeSession({ id, projectId: 'p1', createdAt: now - idleMs - 5000, lastActivityAt: now - idleMs, ...extra });

describe('ticket 1571 tuckMsOf', () => {
  it('defaults to 1 day, 0 is Never, a stray value falls back to the default', () => {
    expect(tuckMsOf(null)).toBe(DAY_MS);
    expect(tuckMsOf(0)).toBeNull();
    expect(tuckMsOf(3)).toBe(3 * DAY_MS);
    expect(tuckMsOf(7)).toBe(7 * DAY_MS);
    expect(tuckMsOf(5)).toBe(TUCK_AWAY.defaultDays * DAY_MS);
  });
});

describe('ticket 1571 chatTucked (pure)', () => {
  it('only MORE than the limit counts: exactly at it is still listed', () => {
    expect(chatTucked(chat('a', DAY_MS), rule, none)).toBe(false);
    expect(chatTucked(chat('a', DAY_MS + 1), rule, none)).toBe(true);
    expect(chatTucked(chat('a', DAY_MS - 1), rule, none)).toBe(false);
  });
  it('a clock that moved back makes a chat look newer, never older', () => {
    expect(chatTucked(chat('a', -60_000), rule, none)).toBe(false);
    expect(chatTucked(chat('a', 2 * DAY_MS), { afterMs: DAY_MS, now: now - 3 * DAY_MS }, none)).toBe(false);
  });
  it('never a pinned, working, waiting, unread, flagged, snoozed or front chat', () => {
    const old = 5 * DAY_MS;
    expect(chatTucked(chat('a', old, { pinned: true }), rule, none)).toBe(false);
    expect(chatTucked(chat('a', old, { status: 'working' }), rule, none)).toBe(false);
    for (const k of ['waiting', 'unread', 'flagged', 'snoozed', 'front'] as const) expect(chatTucked(chat('a', old), rule, { ...none, [k]: new Set(['a']) })).toBe(false);
    expect(chatTucked(chat('a', old), rule, none)).toBe(true);
  });
});

describe('ticket 1571 chatSections tucked group', () => {
  const all = [chat('fresh', 60_000), chat('old1', 2 * DAY_MS), chat('old2', 9 * DAY_MS), chat('wait', 3 * DAY_MS), chat('front', 4 * DAY_MS)];
  const facts = { sessions: Object.fromEntries(all.map((x) => [x.id, x])), attention: [makeAttention({ sessionId: 'wait', projectId: 'p1', kind: 'question', since: now })] };
  it('idle chats leave the list for one tucked group; waiting and front stay; nothing is lost', () => {
    const out = chatSections(all, facts, 'front', { cap: 10, tuck: { afterMs: DAY_MS, now } });
    expect(out.tucked.map((x) => x.id).sort()).toEqual(['old1', 'old2']);
    expect(out.active.map((x) => x.id).sort()).toEqual(['fresh', 'front', 'wait']);
    expect(out.pinned.length + out.active.length + out.more.length + out.parked.length + out.snoozed.length + out.tucked.length).toBe(all.length);
  });
  it('Never (no tuck option) tucks nothing; a flagged chat and a kept chat stay listed', () => {
    expect(chatSections(all, facts, null, { cap: 10 }).tucked).toEqual([]);
    const out = chatSections(all, facts, null, { cap: 10, tuck: { afterMs: DAY_MS, now, flagged: new Set(['old1']) }, keep: new Set(['old2']) });
    expect(out.tucked.map((x) => x.id)).toEqual(['front']);
  });
  it('a snoozed chat stays in its own group, not tucked', () => {
    const out = chatSections(all, facts, null, { cap: 10, snoozed: { old1: 1 }, tuck: { afterMs: DAY_MS, now } });
    expect(out.snoozed.map((x) => x.id)).toEqual(['old1']);
    expect(out.tucked.map((x) => x.id)).not.toContain('old1');
  });
  it('a tucked chat with new activity is back in the list by itself', () => {
    const woke = all.map((x) => (x.id === 'old1' ? { ...x, lastActivityAt: now - 1000 } : x));
    expect(chatSections(woke, facts, null, { cap: 10, tuck: { afterMs: DAY_MS, now } }).active.map((x) => x.id)).toContain('old1');
  });
});

describe('ticket 1571 projectTucked', () => {
  const idle = [chat('a', 2 * DAY_MS), chat('b', 5 * DAY_MS)];
  it('closed when every chat is tucked away', () => { expect(projectTucked(idle, rule, none, undefined)).toBe(true); });
  it('open when any chat is fresh, working, waiting, pinned or in front; and when it has no chats', () => {
    expect(projectTucked([...idle, chat('c', 1000)], rule, none, undefined)).toBe(false);
    expect(projectTucked([...idle, chat('c', 9 * DAY_MS, { status: 'working' })], rule, none, undefined)).toBe(false);
    expect(projectTucked(idle, rule, { ...none, waiting: new Set(['a']) }, undefined)).toBe(false);
    expect(projectTucked(idle, rule, { ...none, front: new Set(['b']) }, undefined)).toBe(false);
    expect(projectTucked([chat('p', 9 * DAY_MS, { pinned: true })], rule, none, undefined)).toBe(false);
    expect(projectTucked([], rule, none, undefined)).toBe(false);
  });
  it("the person's own opening wins until the project has new activity", () => {
    expect(projectTucked(idle, rule, none, now - 1000)).toBe(false);
    expect(projectTucked(idle, rule, none, now - 3 * DAY_MS)).toBe(true); // opened before the newest activity: closed again
  });
});

describe('ticket 1571 tuckClock (nothing folds under the pointer)', () => {
  it('while held the clock stays at the last free value; free it follows now; it never runs ahead', () => {
    expect(tuckClock(false, now, now - 1000)).toBe(now);
    expect(tuckClock(true, now, now - 1000)).toBe(now - 1000);
    expect(tuckClock(true, now, null)).toBe(now);
    expect(tuckClock(true, now - 5000, now)).toBe(now - 5000);
  });
  it('a chat that crosses the limit while held is not tucked until the hold ends', () => {
    const c = chat('a', DAY_MS - 500);
    const free = now - 1000;
    expect(chatTucked(c, { afterMs: DAY_MS, now: tuckClock(true, now + 1000, free) }, none)).toBe(false);
    expect(chatTucked(c, { afterMs: DAY_MS, now: tuckClock(false, now + 1000, free) }, none)).toBe(true);
  });
});
