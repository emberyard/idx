import { describe, expect, it } from 'vitest';
import { MASTER_FRESH as F } from '../src/config-master-memory.js';
import { ageWords, buildBrief, freshVerdict, pickExchanges, type BriefInput, type BriefMessage, type FreshInput } from '../src/master-brief.js';

/** IDX-1608: the two pure rules of a coordinator's fresh start. */

const base: FreshInput = { enabled: true, kind: 'claude', share: 0.1, now: 10 * 3_600_000, lastActivityAt: 10 * 3_600_000, working: false, requestOpen: false, workerWaiting: false, manual: false };

describe('freshVerdict', () => {
  it('starts fresh at the context share, not below it', () => {
    expect(freshVerdict({ ...base, share: F.contextShare })).toEqual({ fresh: true, reason: 'share' });
    expect(freshVerdict({ ...base, share: F.contextShare - 0.01 })).toEqual({ fresh: false, why: 'below' });
  });

  it('starts fresh after the idle time only when the share is over the lower share', () => {
    const idle = { ...base, lastActivityAt: base.now - F.idleMs - 1 };
    expect(freshVerdict({ ...idle, share: F.idleShare + 0.01 })).toEqual({ fresh: true, reason: 'idle' });
    expect(freshVerdict({ ...idle, share: F.idleShare })).toEqual({ fresh: false, why: 'below' });
    expect(freshVerdict({ ...base, lastActivityAt: base.now - F.idleMs + 1000, share: 0.3 })).toEqual({ fresh: false, why: 'below' });
  });

  it('never starts an automatic fresh start on a share that is not reported', () => {
    expect(freshVerdict({ ...base, share: null, lastActivityAt: 0 })).toEqual({ fresh: false, why: 'below' });
    expect(freshVerdict({ ...base, share: Number.NaN })).toEqual({ fresh: false, why: 'below' });
  });

  it('the person can always ask (share unknown, below every limit) unless a rule blocks it', () => {
    expect(freshVerdict({ ...base, share: null, manual: true })).toEqual({ fresh: true, reason: 'manual' });
  });

  it('never in the middle of a turn and never while a question waits, whoever asked', () => {
    for (const manual of [false, true]) {
      expect(freshVerdict({ ...base, share: 0.9, manual, working: true })).toEqual({ fresh: false, why: 'turn' });
      expect(freshVerdict({ ...base, share: 0.9, manual, requestOpen: true })).toEqual({ fresh: false, why: 'question' });
      expect(freshVerdict({ ...base, share: 0.9, manual, workerWaiting: true })).toEqual({ fresh: false, why: 'question' });
    }
  });

  it('Off and an agent that cannot take a fresh conversation are left alone', () => {
    expect(freshVerdict({ ...base, share: 0.9, enabled: false })).toEqual({ fresh: false, why: 'off' });
    expect(freshVerdict({ ...base, share: 0.9, manual: true, kind: 'gemini' })).toEqual({ fresh: false, why: 'agent' });
  });
});

const msgs = (n: number): BriefMessage[] => Array.from({ length: n }, (_, i) => [
  { role: 'user' as const, text: `question ${i}`, ts: i * 10 },
  { role: 'assistant' as const, text: `answer ${i}`, ts: i * 10 + 1 },
]).flat();

const input = (o: Partial<BriefInput> = {}): BriefInput => ({
  today: '2026-12-03', now: 100 * 3_600_000, work: [], totalWork: 0, needs: [], asks: [], decisions: [], messages: [], ...o,
});

describe('pickExchanges', () => {
  it('keeps the last N exchanges, word for word, oldest first', () => {
    const ex = pickExchanges(msgs(10));
    expect(ex).toHaveLength(F.brief.exchanges);
    expect(ex[0]!.user).toBe(`question ${10 - F.brief.exchanges}`);
    expect(ex.at(-1)).toMatchObject({ user: 'question 9', assistant: 'answer 9' });
  });

  it('cuts the coordinator answer from the end and never the person message', () => {
    const long = 'x'.repeat(F.brief.answerChars * 3);
    const person = 'p'.repeat(F.brief.answerChars * 2); // longer than an answer may be, still whole
    const ex = pickExchanges([{ role: 'user', text: person, ts: 1 }, { role: 'assistant', text: long, ts: 2 }]);
    expect(ex[0]!.user).toBe(person);
    expect(ex[0]!.assistant!.length).toBeLessThanOrEqual(F.brief.answerChars);
    expect(ex[0]!.assistant!.startsWith('xxxx')).toBe(true);
    expect(ex[0]!.assistant!.endsWith(F.copy.brief.cut)).toBe(true);
  });

  it('drops older exchanges past the size budget but always keeps the newest', () => {
    const big = (i: number): BriefMessage[] => [{ role: 'user', text: `${i}`.repeat(Math.floor(F.brief.exchangeChars / 3)), ts: i }, { role: 'assistant', text: 'ok', ts: i + 0.5 }];
    const ex = pickExchanges([...big(1), ...big(2), ...big(3)]);
    expect(ex.map((e) => e.user[0])).toEqual(['2', '3']);
    const one = pickExchanges([{ role: 'user', text: 'q'.repeat(F.brief.exchangeChars * 2), ts: 1 }]);
    expect(one).toHaveLength(1);
  });

  it('joins several answers after one message and skips empty text', () => {
    const ex = pickExchanges([{ role: 'user', text: 'hi', ts: 1 }, { role: 'assistant', text: 'a', ts: 2 }, { role: 'assistant', text: '  ', ts: 3 }, { role: 'assistant', text: 'b', ts: 4 }]);
    expect(ex).toEqual([{ user: 'hi', assistant: 'a\n\nb', ts: 1 }]);
  });
});

describe('buildBrief', () => {
  it('carries the date, the work, who waits, open asks, the person\'s rules and the last exchanges', () => {
    const text = buildBrief(input({
      work: [{ title: 'Fix login', state: 'Working', owner: 'Login chat, claude' }, { title: 'Pricing page', state: 'Needs you', owner: null }],
      totalWork: 2, needs: [{ title: 'Pricing page', state: 'Needs you', owner: null }],
      asks: [{ text: 'Ship the pricing page', state: 'handed', askedAt: 100 * 3_600_000 - 3 * 3_600_000, repeatCount: 2, handedTo: 'Pricing page' }, { text: 'Rename the repo', state: 'open', askedAt: 0, repeatCount: 1, handedTo: null }],
      decisions: [{ text: 'Never deploy on Fridays', who: 'person_said' }, { text: 'Seems to prefer short answers', who: 'inferred' }],
      messages: msgs(2),
    }));
    expect(text).toContain('Today: 2026-12-03.');
    expect(text).toContain('Work now:\n- Working · Fix login · Login chat, claude\n- Needs you · Pricing page');
    expect(text).toContain('Waiting on the Owner:\n- Needs you · Pricing page');
    expect(text).toContain('"Ship the pricing page" (asked 3 h ago, 2 times, handed to Pricing page)');
    expect(text).toContain('"Rename the repo" (asked 4 d ago)');
    expect(text).toContain('Rules the Owner gave:\n- Never deploy on Fridays');
    expect(text).toContain('Noted by you, not confirmed (not rules):\n- Seems to prefer short answers');
    expect(text.split('\n\n').find((b) => b.startsWith('Rules the Owner gave:'))).not.toContain('Seems to prefer');
    expect(text).toContain('Owner: question 0\nYou: answer 0\n\nOwner: question 1\nYou: answer 1');
  });

  it('leaves empty sections out and says so for work and asks', () => {
    const text = buildBrief(input());
    expect(text).toContain(F.copy.brief.workNone);
    expect(text).toContain(F.copy.brief.asksNone);
    expect(text).toContain(F.copy.brief.exchangesNone);
    expect(text).not.toContain('Waiting on the Owner');
    expect(text).not.toContain('Rules the Owner gave');
  });

  it('caps every list and says how many work rows are shown', () => {
    const many = Array.from({ length: F.brief.workRows + 5 }, (_, i) => ({ title: `Item ${i}`, state: 'Open', owner: null }));
    const text = buildBrief(input({ work: many, totalWork: many.length }));
    expect(text).toContain(`Work now (${F.brief.workRows} of ${many.length} shown):`);
    expect(text).not.toContain(`Item ${F.brief.workRows}\n`);
    const asks = Array.from({ length: F.brief.asksRows + 3 }, (_, i) => ({ text: `ask ${i}`, state: 'open' as const, askedAt: 0, repeatCount: 1, handedTo: null }));
    expect((buildBrief(input({ asks })).match(/^- "ask /gm) ?? [])).toHaveLength(F.brief.asksRows);
  });

  it('includes the standing instructions only when handed', () => {
    expect(buildBrief(input())).not.toContain(F.copy.brief.instructions);
    expect(buildBrief(input({ instructions: 'You are the Team Lead.' }))).toContain(`${F.copy.brief.instructions}\nYou are the Team Lead.`);
  });

  it('is a pure function: the same input gives the same text, and one line of a title cannot break the layout', () => {
    const i = input({ work: [{ title: 'two\nlines   here', state: 'Open', owner: null }], totalWork: 1, messages: msgs(1) });
    expect(buildBrief(i)).toBe(buildBrief(i));
    expect(buildBrief(i)).toContain('- Open · two lines here');
  });
});

describe('ageWords', () => {
  it('uses one coarse unit', () => {
    expect(ageWords(0)).toBe('just now');
    expect(ageWords(5 * 60_000)).toBe('5 min ago');
    expect(ageWords(3 * 3_600_000)).toBe('3 h ago');
    expect(ageWords(72 * 3_600_000)).toBe('3 d ago');
  });
});
