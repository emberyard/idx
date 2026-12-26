import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ActivityPage } from '../activity/ActivityPage';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { Button } from '../ui';
import { TopBar } from './TopBar';

// IDX-1196: from the 720x480 minimum window to a wide display, columns may shrink inside the pane and
// controls take a minimum height so larger text grows them instead of clipping. jsdom cannot measure a
// window, so these pin the classes; `pnpm live:layout` / `live:display` measure the real thing.
describe('window fit (IDX-1196)', () => {
  it('lets the top-bar chat slot shrink so the window controls stay inside the bar', () => {
    renderWithIdx(<TopBar />, { state: { view: 'chat', sidebarOpen: true } });
    const slot = screen.getByTestId('topbar-chat');
    expect(slot.className).toMatch(/\bmin-w-0\b/);
    expect(slot.className).toMatch(/\boverflow-hidden\b/);
    expect(slot.className).not.toMatch(/\bmin-w-40\b/);
    expect(slot.parentElement!.className).toMatch(/\boverflow-x-clip\b/);
  });

  it('keeps the settings column able to shrink inside the pane', async () => {
    renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'general' } });
    const col = await screen.findByTestId('settings-column');
    expect(col.className).toMatch(/\bmin-w-0\b/);
    expect(col.parentElement!.className).toMatch(/\bmin-w-0\b/);
  });

  it('keeps the activity column full width and able to shrink (ticket 1602: the page fills the window)', async () => {
    renderWithIdx(<ActivityPage />, { client: createFakeHost({}), state: { view: 'activity' } });
    const col = await screen.findByTestId('activity-column');
    expect(col.className).toMatch(/\b(w-full|box-content)\b/);
    expect(col.className).toMatch(/\bmin-w-0\b/);
    expect(screen.getByTestId('activity-page').className).toMatch(/\bmin-w-0\b/);
  });

  it('gives every button size a minimum height, not a fixed one', () => {
    renderWithIdx(<><Button size="md">a</Button><Button size="sm">b</Button><Button size="xs">c</Button></>);
    for (const b of screen.getAllByRole('button')) {
      expect(b.className).toMatch(/\bmin-h-control(-sm|-xs)?\b/);
      expect(b.className).not.toMatch(/(^|\s)h-control/);
    }
  });
});
