import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, sanitizePrefs, usePrefs } from './prefs';

it('updates and persists prefs', () => {
  expect(usePrefs.getState().chatWidth).toBe(DEFAULT_PREFS.chatWidth);
  usePrefs.getState().update({ chatWidth: 'wide' });
  expect(usePrefs.getState().chatWidth).toBe('wide');
  expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').chatWidth).toBe('wide');
});

describe('chat width (ticket 231)', () => {
  it('Auto is the default for a new install', () => {
    expect(DEFAULT_PREFS.chatWidth).toBe('auto');
    expect(sanitizePrefs({}).chatWidth).toBe('auto');
  });
  it('older values keep their meaning: normal becomes Auto, wide and full stay', () => {
    expect(sanitizePrefs({ chatWidth: 'normal' }).chatWidth).toBe('auto');
    expect(sanitizePrefs({ chatWidth: 'wide' }).chatWidth).toBe('wide');
    expect(sanitizePrefs({ chatWidth: 'full' }).chatWidth).toBe('full');
    expect(sanitizePrefs({ chatWidth: 'medium' }).chatWidth).toBe('medium');
    expect(sanitizePrefs({ chatWidth: 'narrow' }).chatWidth).toBe('narrow');
    expect(sanitizePrefs({ chatWidth: 'bogus' }).chatWidth).toBe('auto');
  });
  it('per-project and per-window picks are kept, migrated and filtered', () => {
    const p = sanitizePrefs({ chatWidthByProject: { a: 'normal', b: 'full', c: 'nope' }, chatWidthByWindow: { w1: 'narrow', w2: 7 } });
    expect(p.chatWidthByProject).toEqual({ a: 'auto', b: 'full' });
    expect(p.chatWidthByWindow).toEqual({ w1: 'narrow' });
    expect(sanitizePrefs(null).chatWidthByProject).toEqual({});
  });
});
