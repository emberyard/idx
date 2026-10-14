import { describe, expect, it } from 'vitest';
import { SHORTCUT_LEARNING } from '#config';
import { EMPTY_LEARN, hintDue, idForCombo, learnNext, type HintContext, type LearnState, recordClick, recordKey, resetLearn, sanitizeLearn, setMuted } from './hintEngine';

const H = SHORTCUT_LEARNING.hints;
const ok = (now: number): HintContext => ({ enabled: true, busy: false, now });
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

describe('hint engine (IDX-183)', () => {
  it('stays quiet until the click threshold, then hints at 3, 8, 20, 50 and no more', () => {
    expect(H.clickThresholds).toEqual([3, 8, 20, 50]);
    const { hinted } = clickDays('close.focused', 200);
    expect(hinted).toEqual([3, 8, 20, 50]);
  });
  it('caps hints per shortcut at maxPerShortcut', () => {
    expect(H.maxPerShortcut).toBe(4);
    expect(clickDays('close.focused', 500).state.shown['close.focused']).toBe(4);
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
    expect(recordClick(held.state, 'chat.new', ok(2_000 + H.cooldownMs)).hint).toBe(true);
  });
  it('is silent while the user is typing / a chat needs them, and when the master toggle is off', () => {
    let st = EMPTY_LEARN;
    for (let i = 0; i < 2; i++) st = recordClick(st, 'close.focused', ok(1)).state;
    expect(recordClick(st, 'close.focused', { enabled: true, busy: true, now: 5 }).hint).toBe(false);
    expect(recordClick(st, 'close.focused', { enabled: false, busy: false, now: 5 }).hint).toBe(false);
    // still counted, so it fires at the next calm click
    expect(recordClick(recordClick(st, 'close.focused', { enabled: true, busy: true, now: 5 }).state, 'close.focused', ok(6)).hint).toBe(true);
  });
  it('marks a shortcut learned after two keyboard uses and stops hinting it', () => {
    let st = recordKey(EMPTY_LEARN, 'close.focused');
    expect(st.learned['close.focused']).toBeUndefined();
    st = recordKey(st, 'close.focused');
    expect(st.learned['close.focused']).toBe(true);
    expect(clickDays('close.focused', 10, st).hinted).toEqual([]);
    expect(learnNext({ ...st, clicks: { 'close.focused': 9 } })).toEqual([]);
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
});
