import { screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { BROWSER_ATTACH, BROWSER_PREFS } from '#config';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { BrowserRows, useBrowserPrefsSync } from './BrowserSettings';

function Both() { useBrowserPrefsSync(); return <BrowserRows />; }
const resetOf = (name: string) => screen.getByRole('button', { name: new RegExp(`Reset to default: ${name}`) });

describe('ticket 527: Settings ▸ Browser', () => {
  it('defaults are Google; a change is sent to main; the row reset restores it', async () => {
    usePrefs.getState().update({ browserSearch: null, browserStart: null });
    renderWithIdx(<Both />);
    const field = screen.getByRole('textbox', { name: 'Search engine address' });
    expect(field).toHaveValue('https://www.google.com/search?q={query}');
    expect(pm().browser.setPrefs).toHaveBeenLastCalledWith(null, null);
    await userEvent.clear(field);
    await userEvent.type(field, 'https://duckduckgo.com/?q={{query}{Enter}');
    expect(pm().browser.setPrefs).toHaveBeenLastCalledWith('https://duckduckgo.com/?q={query}', null);
    await userEvent.click(resetOf('Search engine address'));
    expect(pm().browser.setPrefs).toHaveBeenLastCalledWith(null, null);
  });
  it('an address that is not http(s) is refused with a message and not saved; an empty start page is kept (built-in page)', async () => {
    usePrefs.getState().update({ browserSearch: null, browserStart: null });
    renderWithIdx(<Both />);
    const start = screen.getByRole('textbox', { name: 'New tab opens' });
    await userEvent.clear(start);
    await userEvent.type(start, 'javascript:alert(1){Enter}');
    expect(screen.getByText(BROWSER_PREFS.copy.invalid)).toBeInTheDocument();
    expect(usePrefs.getState().browserStart).toBeNull();
    await userEvent.clear(start);
    await userEvent.type(start, 'https://news.example{Enter}');
    expect(usePrefs.getState().browserStart).toBe('https://news.example');
    await userEvent.clear(start);
    await userEvent.tab();
    expect(usePrefs.getState().browserStart).toBe('');
  });
  it('IDX-559: console errors to attach: default shown, a number saved, junk refused, the row reset restores the default', async () => {
    usePrefs.getState().update({ browserAttachErrors: null });
    renderWithIdx(<Both />);
    const field = screen.getByRole('textbox', { name: 'Console errors to attach' });
    expect(field).toHaveAttribute('placeholder', String(BROWSER_ATTACH.defaultMaxErrors));
    await userEvent.type(field, '3{Enter}');
    expect(usePrefs.getState().browserAttachErrors).toBe(3);
    await userEvent.clear(field);
    await userEvent.type(field, '99{Enter}');
    expect(screen.getByText(/Enter a whole number from 0 to 50/)).toBeInTheDocument();
    expect(usePrefs.getState().browserAttachErrors).toBe(3);
    await userEvent.click(resetOf('Console errors to attach'));
    expect(usePrefs.getState().browserAttachErrors).toBeNull();
  });
});
