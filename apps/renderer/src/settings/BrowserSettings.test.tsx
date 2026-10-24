import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { BROWSER_PREFS } from '#config';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { BrowserSettings, useBrowserPrefsSync } from './BrowserSettings';

function Both() { useBrowserPrefsSync(); return <BrowserSettings />; }

describe('ticket 527: Settings ▸ Browser', () => {
  it('defaults are Google; a change is sent to main; Reset to default restores it', async () => {
    usePrefs.getState().update({ browserSearch: null, browserStart: null });
    renderWithIdx(<Both />);
    expect(screen.getByRole('textbox', { name: BROWSER_PREFS.copy.searchLabel })).toHaveValue('');
    expect(screen.getByRole('textbox', { name: BROWSER_PREFS.copy.searchLabel })).toHaveAttribute('placeholder', 'https://www.google.com/search?q={query}');
    expect(pm().browser.setPrefs).toHaveBeenLastCalledWith(null, null);
    const field = screen.getByRole('textbox', { name: BROWSER_PREFS.copy.searchLabel });
    await userEvent.type(field, 'https://duckduckgo.com/?q={{query}{Enter}');
    expect(pm().browser.setPrefs).toHaveBeenLastCalledWith('https://duckduckgo.com/?q={query}', null);
    await userEvent.click(screen.getAllByRole('button', { name: BROWSER_PREFS.copy.reset })[0]!);
    expect(pm().browser.setPrefs).toHaveBeenLastCalledWith(null, null);
  });
  it('an address that is not http(s) is refused with a message and not saved; an empty start page is kept (built-in page)', async () => {
    usePrefs.getState().update({ browserSearch: null, browserStart: null });
    renderWithIdx(<Both />);
    const start = screen.getByRole('textbox', { name: BROWSER_PREFS.copy.startLabel });
    await userEvent.type(start, 'javascript:alert(1)');
    expect(screen.getByRole('alert')).toHaveTextContent(BROWSER_PREFS.copy.invalid);
    await userEvent.tab();
    expect(usePrefs.getState().browserStart).toBeNull();
    await userEvent.clear(start);
    await userEvent.type(start, 'https://news.example{Enter}');
    expect(usePrefs.getState().browserStart).toBe('https://news.example');
  });
});
