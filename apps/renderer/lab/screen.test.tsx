import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, usePrefs } from '../src/theme/prefs';
import { seedLabPrefs } from './screen';

/**
 * the bypass colour rule (D04): the bypass-notice story was missing in dark captures because a stored "Don't show again"
 * survived `setState` and came back on the next prefs write. The seed must win in both themes.
 */
describe('lab bypass notice is deterministic', () => {
  afterEach(() => {
    localStorage.clear();
    usePrefs.setState({ ...DEFAULT_PREFS });
  });

  it('a stored dismissal does not hide the bypass story, and a later prefs write keeps it showing', () => {
    localStorage.setItem('idx.prefs', JSON.stringify({ ...DEFAULT_PREFS, bypassNoticeDismissed: true, chatWidth: 'full' }));
    usePrefs.setState({ ...DEFAULT_PREFS, bypassNoticeDismissed: true });
    seedLabPrefs('bypass');
    expect(usePrefs.getState().bypassNoticeDismissed).toBe(false);
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').bypassNoticeDismissed).toBe(false);
    usePrefs.getState().update({ chatWidth: 'wide' });
    expect(usePrefs.getState().bypassNoticeDismissed).toBe(false);
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').bypassNoticeDismissed).toBe(false);
  });

  it('every other scene stays dismissed so the notice is not on unrelated screens', () => {
    seedLabPrefs('answer');
    expect(usePrefs.getState().bypassNoticeDismissed).toBe(true);
  });
});
