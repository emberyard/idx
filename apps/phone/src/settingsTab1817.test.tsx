import { cleanup, render, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import { TabBar } from './parts/TabBar';
import { SettingsScreen } from './screens/Settings';
import { ConnContext } from './app';
import type { Connection } from './connection';

afterEach(cleanup);

describe('Settings is the third bottom tab (ticket 1817)', () => {
  it('Inbox, Projects, Settings in that order, Settings linking to its screen and marked when current', () => {
    render(<TabBar current="settings" />);
    const bar = screen.getByTestId('tabbar');
    expect(within(bar).getAllByRole('link').map((a) => a.getAttribute('data-testid'))).toEqual(['tab-home', 'tab-projects', 'tab-settings']);
    const s = screen.getByTestId('tab-settings');
    expect(s.getAttribute('href')).toBe('#/settings');
    expect(s.getAttribute('aria-current')).toBe('page');
    expect(s.textContent).toContain(PHONE_WEB.copy.tabs.settings);
  });
  it('a Mac that has no Settings screen gets no Settings tab', () => {
    render(<TabBar current="home" more={false} />);
    expect(screen.queryByTestId('tab-settings')).toBeNull();
  });
  it('the Settings screen is a root screen: no Back button, same content', () => {
    render(<ConnContext.Provider value={{ call: async () => ({ subscribed: false, enabled: false }) } as unknown as Connection}><SettingsScreen /></ConnContext.Provider>);
    expect(screen.getByTestId('settings-screen').querySelector('.bar-back')).toBeNull();
    expect(screen.getByTestId('settings-alerts')).toBeTruthy();
  });
});
