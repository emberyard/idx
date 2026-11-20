import { describe, expect, it } from 'vitest';
import { SHORTCUT_LEARNING } from '#config';
import { EMPTY_LEARN, hintDue, idForCombo, learnNext, type HintContext, type LearnState, recordClick, recordKey, resetLearn, resurfaceGap, sanitizeLearn, setMuted } from './hintEngine';

const H = SHORTCUT_LEARNING.hints;
const ok = (now: number): HintContext => ({ enabled: true, busy: false, now, mode: 'normal' });
const relentless = (now: number, sessionShown?: ReadonlySet<'close.focused'>): HintContext => ({ enabled: true, busy: false, now, mode: 'relentless', ...(sessionShown ? { sessionShown } : {}) });
const NORMAL = H.modes.normal;
const REL = H.modes.relentless;
const DAY = 86_400_000;

/** Click `id` `n` times, one per day (so the cooldown never interferes); returns the final state and the click counts that hinted. */
function clickDays(id: 'close.focused', n: number, start: LearnState = EMPTY_LEARN): { state: LearnState; hinted: number[] } {
  let state = start;
  const hinted: number[] = [];
  for (let i = 1; i <= n; i++) {
    const r = recordClick(state, id, ok(i * DAY));
    state = r.state;
    if (r.hint) hinted.push(state.clicks[id] ?? 0);
  }
  return { state, hinted };
}

/** Click `id` once every `everyMs`; returns the times (ms) at which a hint showed. */
function clickEvery(everyMs: number, n: number, mode: (now: number, s?: ReadonlySet<'close.focused'>) => HintContext, start: LearnState = EMPTY_LEARN, sessionOnce = false): { state: LearnState; at: number[] } {
  let state = start;
  const at: number[] = [];
  const seen = new Set<'close.focused'>();
  for (let i = 1; i <= n; i++) {
    const now = i * everyMs;
    const r = recordClick(state, 'close.focused', mode(now, sessionOnce ? seen : undefined));
    state = r.state;
    if (r.hint) { at.push(now); seen.add('close.focused'); }
  }
  return { state, at };
}

describe('hint engine (IDX-183)', () => {
  it('stays quiet until the click threshold, then hints at 3, 8, 20, 50', () => {
    expect(H.clickThresholds).toEqual([3, 8, 20, 50]);
    const { hinted } = clickDays('close.focused', 50);
    expect(hinted).toEqual([3, 8, 20, 50]);
  });
  it('IDX-602: there is no per-shortcut cap; the hint keeps coming back after the first four', () => {
    expect('maxPerShortcut' in H).toBe(false);
    const { state, hinted } = clickDays('close.focused', 50 + 200);
    expect(state.shown['close.focused']).toBe(hinted.length);
    expect(hinted.length).toBeGreaterThan(H.clickThresholds.length + 3);
  });
  it('never hints twice within the cooldown, but the hint stays due and fires once the cooldown is over', () => {
    let st = EMPTY_LEARN;
    for (let i = 0; i < 2; i++) st = recordClick(st, 'close.focused', ok(1_000 + i)).state;
    const first = recordClick(st, 'close.focused', ok(2_000));
    expect(first.hint).toBe(true);
    // another shortcut reaches its threshold a minute later: held back
    let other = first.state;
    for (let i = 0; i < 2; i++) other = recordClick(other, 'chat.new', ok(60_000)).state;
    const held = recordClick(other, 'chat.new', ok(60_001));
    expect(held.hint).toBe(false);
    expect(held.state.clicks['chat.new']).toBe(3);
    // the next click after the cooldown shows it
    expect(recordClick(held.state, 'chat.new', ok(2_000 + NORMAL.cooldownMs)).hint).toBe(true);
  });
  it('is silent while the user is typing / a chat needs them, and when the master toggle is off', () => {
    let st = EMPTY_LEARN;
    for (let i = 0; i < 2; i++) st = recordClick(st, 'close.focused', ok(1)).state;
    expect(recordClick(st, 'close.focused', { enabled: true, busy: true, now: 5, mode: 'normal' }).hint).toBe(false);
    expect(recordClick(st, 'close.focused', { enabled: false, busy: false, now: 5, mode: 'normal' }).hint).toBe(false);
    // still counted, so it fires at the next calm click
    expect(recordClick(recordClick(st, 'close.focused', { enabled: true, busy: true, now: 5, mode: 'normal' }).state, 'close.focused', ok(6)).hint).toBe(true);
  });
  it('marks a shortcut learned after two keyboard uses; learned is a progress mark, not a mute (IDX-498)', () => {
    let st = recordKey(EMPTY_LEARN, 'close.focused');
    expect(st.learned['close.focused']).toBeUndefined();
    st = recordKey(st, 'close.focused');
    expect(st.learned['close.focused']).toBe(true);
    expect(clickDays('close.focused', 4, st).hinted).toEqual([]);
    expect(learnNext({ ...st, clicks: { 'close.focused': 9 } })).toEqual([]);
  });
  it('IDX-498: after learned, the hint returns at 5, then 15 more, then 40 more clicks, and 40 again', () => {
    expect(NORMAL.resurfaceAfterClicks).toEqual([5, 15, 40]);
    const learned = recordKey(recordKey(EMPTY_LEARN, 'close.focused'), 'close.focused');
    const { state, hinted } = clickDays('close.focused', 5 + 15 + 40 + 40, learned);
    expect(hinted).toEqual([5, 20, 60, 100]);
    expect(state.resurfaced['close.focused']).toBe(4);
    expect(resurfaceGap(0, 'normal')).toBe(5);
    expect(resurfaceGap(2, 'normal')).toBe(40);
    expect(resurfaceGap(9, 'normal')).toBe(40);
  });
  it('IDX-498: using the key again starts the click count over', () => {
    const learned = recordKey(recordKey(EMPTY_LEARN, 'close.focused'), 'close.focused');
    let st = clickDays('close.focused', 4, learned).state;
    st = recordKey(st, 'close.focused');
    expect(st.since['close.focused']).toBeUndefined();
    expect(clickDays('close.focused', 4, st).hinted).toEqual([]);
  });
  it('IDX-498: closing the last first-run hint is not the end: further clicks bring it back', () => {
    const { hinted } = clickDays('close.focused', 50 + 5 + 15, EMPTY_LEARN);
    expect(hinted).toEqual([3, 8, 20, 50, 55, 70]);
  });
  it('IDX-498: never twice in one session for the same action, and the clicks still count', () => {
    const learned = recordKey(recordKey(EMPTY_LEARN, 'close.focused'), 'close.focused');
    let st = learned;
    for (let i = 1; i <= 4; i++) st = recordClick(st, 'close.focused', ok(i * DAY)).state;
    const blocked = recordClick(st, 'close.focused', { ...ok(5 * DAY), sessionShown: new Set(['close.focused']) });
    expect(blocked.hint).toBe(false);
    expect(blocked.state.since['close.focused']).toBe(5);
    expect(recordClick(blocked.state, 'close.focused', ok(6 * DAY)).hint).toBe(true);
  });
  it('IDX-498: mute stops it for good, even learned and past the gap; unmute brings it back', () => {
    const learned = recordKey(recordKey(EMPTY_LEARN, 'close.focused'), 'close.focused');
    const muted = setMuted(learned, 'close.focused', true);
    expect(clickDays('close.focused', 200, muted).hinted).toEqual([]);
    expect(clickDays('close.focused', 5, setMuted(muted, 'close.focused', false)).hinted).toEqual([5]);
  });
  it('IDX-498: reset clears learned, counts and the backoff', () => {
    const learned = recordKey(recordKey(EMPTY_LEARN, 'close.focused'), 'close.focused');
    const { state } = clickDays('close.focused', 25, learned);
    expect(state.resurfaced['close.focused']).toBe(2);
    expect(resetLearn()).toEqual(EMPTY_LEARN);
    expect(clickDays('close.focused', 3, resetLearn()).hinted).toEqual([3]);
  });
  it('mute silences one shortcut only and can be undone', () => {
    const muted = setMuted(EMPTY_LEARN, 'close.focused', true);
    expect(clickDays('close.focused', 10, muted).hinted).toEqual([]);
    expect(clickDays('chat.new' as 'close.focused', 3, muted).hinted).toEqual([3]);
    expect(clickDays('close.focused', 3, setMuted(muted, 'close.focused', false)).hinted).toEqual([3]);
  });
  it('reset forgets everything', () => {
    const { state } = clickDays('close.focused', 5);
    expect(resetLearn()).toEqual(EMPTY_LEARN);
    expect(clickDays('close.focused', 3, resetLearn()).hinted).toEqual([3]);
    expect(hintDue(state, 'close.focused', ok(10 * DAY))).toBe(false);
  });
  it('ranks Learn these next by clicks, skipping learned ones, capped', () => {
    const st: LearnState = { ...EMPTY_LEARN, clicks: { 'chat.new': 5, 'close.focused': 9, palette: 1, 'sidebar.toggle': 7 }, learned: { 'sidebar.toggle': true } };
    expect(learnNext(st).map((r) => r.id)).toEqual(['close.focused', 'chat.new', 'palette']);
    expect(learnNext(st, 1)).toHaveLength(1);
  });
  it('survives a round trip through JSON and drops junk', () => {
    const { state } = clickDays('close.focused', 9);
    expect(sanitizeLearn(JSON.parse(JSON.stringify(state)))).toEqual(state);
    expect(sanitizeLearn({ clicks: { nope: 3, palette: -2, 'chat.new': 4 }, muted: { palette: 'yes' }, lastShownAt: 'x' })).toEqual({ ...EMPTY_LEARN, clicks: { 'chat.new': 4 } });
    expect(sanitizeLearn(null)).toEqual(EMPTY_LEARN);
  });
  it('maps a combo to its shortcut', () => {
    expect(idForCombo('mod+w')).toBe('close.focused');
    expect(idForCombo('mod+nothing')).toBeNull();
  });

  describe('IDX-602 relentless', () => {
    const learned = recordKey(recordKey(EMPTY_LEARN, 'close.focused'), 'close.focused');
    it('is not the default; Once is, and Every time still has a shorter cooldown and a longer toast', () => {
      expect(H.defaultMode).toBe('normal');
      expect(REL.cooldownMs).toBeLessThan(NORMAL.cooldownMs);
      expect(REL.dismissMs).toBeGreaterThan(NORMAL.dismissMs);
      expect(REL.resurfaceAfterClicks[0]).toBeLessThan(NORMAL.resurfaceAfterClicks[0]!);
    });
    it('shows again every few clicks, forever, even for a learned key', () => {
      const { at, state } = clickEvery(REL.cooldownMs, 60, relentless, learned);
      expect(at.length).toBe(20); // every 3rd click
      expect(state.shown['close.focused']).toBe(20);
    });
    it('Normal over the same clicks hints far less (the old backoff)', () => {
      expect(clickEvery(REL.cooldownMs, 60, (n) => ok(n), learned).at.length).toBeLessThan(5);
    });
    it('respects the Relentless cooldown: a due hint waits until it is over, then fires', () => {
      let st: LearnState = { ...learned, since: { 'close.focused': 10 }, lastShownAt: 1_000 };
      expect(recordClick(st, 'close.focused', relentless(1_000 + REL.cooldownMs - 1)).hint).toBe(false);
      st = recordClick(st, 'close.focused', relentless(1_000 + REL.cooldownMs - 1)).state;
      expect(recordClick(st, 'close.focused', relentless(1_000 + REL.cooldownMs)).hint).toBe(true);
    });
    it('is not limited to once per session; Normal is', () => {
      const due: LearnState = { ...learned, since: { 'close.focused': 10 } };
      const seen = new Set<'close.focused'>(['close.focused']);
      expect(recordClick(due, 'close.focused', relentless(5 * DAY, seen)).hint).toBe(true);
      expect(recordClick(due, 'close.focused', { ...ok(5 * DAY), sessionShown: seen }).hint).toBe(false);
    });
    it("Don't remind me still stops it, however many clicks; unmuting brings it back", () => {
      const muted = setMuted(learned, 'close.focused', true);
      expect(clickEvery(REL.cooldownMs, 300, relentless, muted).at).toEqual([]);
      expect(clickEvery(REL.cooldownMs, 3, relentless, setMuted(muted, 'close.focused', false)).at.length).toBe(1);
    });
    it('a learned shortcut still resurfaces, and using the key resets the count', () => {
      expect(clickEvery(REL.cooldownMs, REL.resurfaceAfterClicks[0]!, relentless, learned).at.length).toBe(1);
      const mid = clickEvery(REL.cooldownMs, REL.resurfaceAfterClicks[0]! - 1, relentless, learned).state;
      expect(clickEvery(REL.cooldownMs, 1, relentless, recordKey(mid, 'close.focused')).at).toEqual([]);
    });
  });
});
