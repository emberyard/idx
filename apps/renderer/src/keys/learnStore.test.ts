import { SHORTCUT_LEARNING } from '#config';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EMPTY_LEARN, type LearnState } from './hintEngine';
import { useLearn } from './learnStore';

/** IDX-1196: shortcut learning is local only. Corrupt storage, unknown ids, and a full disk must not drop the in-memory copy or throw. */

const KEY = SHORTCUT_LEARNING.hints.stateKey;

function learned(over: Partial<LearnState> = {}): LearnState {
  return { ...EMPTY_LEARN, ...over };
}

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
  useLearn.getState().set(EMPTY_LEARN);
});

describe('useLearn', () => {
  it('keeps a known shortcut and drops an unknown id, a negative clock, and a non-number', async () => {
    localStorage.setItem(KEY, JSON.stringify({
      clicks: { 'chat.new': 4, 'not.a.shortcut': 99, 'chat.new.extra': 1 },
      learned: { 'chat.new': true, bogus: true },
      lastShownAt: -5,
      keys: { 'chat.new': Number.NaN },
    }));
    vi.resetModules();
    const fresh = await import('./learnStore');
    const state = fresh.useLearn.getState().state;
    expect(state.clicks).toEqual({ 'chat.new': 4 });
    expect(state.learned).toEqual({ 'chat.new': true });
    expect(state.keys).toEqual({});
    expect(state.lastShownAt).toBe(0);
    fresh.useLearn.getState().set(EMPTY_LEARN);
  });

  it('loads an empty map when the stored JSON is corrupt', async () => {
    localStorage.setItem(KEY, '{');
    vi.resetModules();
    const fresh = await import('./learnStore');
    expect(fresh.useLearn.getState().state).toEqual(EMPTY_LEARN);
  });

  it('writes the new state, then an undo back to empty removes the counts', () => {
    const next = learned({ clicks: { 'chat.new': 3 }, muted: { 'chat.new': true }, lastShownAt: 1_700_000_000_000 });
    useLearn.getState().set(next);
    expect(useLearn.getState().state.clicks['chat.new']).toBe(3);
    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}')).toMatchObject({ clicks: { 'chat.new': 3 }, muted: { 'chat.new': true } });
    useLearn.getState().set(EMPTY_LEARN);
    expect(useLearn.getState().state.clicks).toEqual({});
    expect(JSON.parse(localStorage.getItem(KEY) ?? '{}').clicks).toEqual({});
  });

  it('keeps the new state in memory when localStorage refuses the write', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('quota'); });
    const next = learned({ clicks: { 'chat.new': 7 } });
    expect(() => useLearn.getState().set(next)).not.toThrow();
    expect(useLearn.getState().state.clicks['chat.new']).toBe(7);
  });
});
