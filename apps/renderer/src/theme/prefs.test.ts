import { expect, it } from 'vitest';
import { DEFAULT_PREFS, usePrefs } from './prefs';

it('updates and persists prefs', () => {
  expect(usePrefs.getState().chatWidth).toBe(DEFAULT_PREFS.chatWidth);
  usePrefs.getState().update({ chatWidth: 'wide' });
  expect(usePrefs.getState().chatWidth).toBe('wide');
  expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').chatWidth).toBe('wide');
});
