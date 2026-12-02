import { SETTINGS_NAV } from '#config';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { usePrefs } from '../theme/prefs';
import { mockMatchMedia } from '../test/media';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createIdxStore } from '../store/store';
import { SettingsShell } from './SettingsView';

// ticket 1571: this fixture holds an old chat; the tuck-away rule has its own tests (sidebar/tuckAway.test.tsx).
beforeEach(() => { usePrefs.getState().update({ tuckAwayDays: 0 }); });

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { App } = await import('../app/App');

/**
 * ticket 1577: Settings is a page in the content area. Its section list is a column inside it, a header names the way back, Esc goes back, and
 * the main sidebar around it is the same sidebar (the App tests below).
 */
describe('Settings in the content area', () => {
  it('has its section list as a column of the page and no dialog, scrim or dimmed app around it', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    const page = screen.getByRole('region', { name: SETTINGS_NAV.copy.title });
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(document.querySelector('[data-dialog-scrim]')).toBeNull();
    const slot = document.querySelector('[data-settings-nav-slot]') as HTMLElement;
    expect(page.contains(slot)).toBe(true);
    expect(slot.querySelector('[data-testid="settings-nav"]')).not.toBeNull();
    expect(slot.querySelector('[data-settings-search]')).not.toBeNull();
  });

  it('names the way back after where the person was, and Esc goes back', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    const { store } = renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general', settingsReturn: 'projects' } });
    expect(screen.getByTestId('settings-back')).toHaveAccessibleName(SETTINGS_NAV.copy.backTo(SETTINGS_NAV.copy.places.projects!));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(store.getState().view).toBe('projects');
  });

  it('the header reads Settings and the section, as a normal content header', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'appearance' } });
    const header = document.querySelector('[data-settings-header]') as HTMLElement;
    expect(header).toHaveTextContent(SETTINGS_NAV.copy.title);
    expect(screen.getByTestId('settings-header-section')).toHaveTextContent('Appearance');
  });

  it('beside the window buttons (no sidebar docked) the header leaves the window chrome its room (ticket 1581) and keeps the row class; with a sidebar it does not', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    (window as { idx?: unknown }).idx = {};
    try {
      renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general', sidebarOpen: false } });
      const header = document.querySelector('[data-settings-header]') as HTMLElement;
      expect(header.style.paddingLeft).toBe('var(--chrome-w)');
      expect(header.querySelector('[data-traffic-inset]')).toBeNull();
      expect(header).toHaveClass('traffic-row');
    } finally { delete (window as { idx?: unknown }).idx; }
  });

  it('with the sidebar docked the header has no window-button row', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general', sidebarOpen: true } });
    const header = document.querySelector('[data-settings-header]') as HTMLElement;
    expect(header).not.toHaveClass('traffic-row');
    expect(header.querySelector('[data-traffic-inset]')).toBeNull();
  });
});

const host = () => createFakeHost({
  'project.list': () => [makeProject({ id: 'p1', name: 'idx', kind: 'repo' })],
  'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1'], activeProjectId: 'p1', layout: {} } as never],
  'session.list': () => [makeSession({ id: 's1', projectId: 'p1', title: 'Fix the thing' })],
  'profile.list': () => [makeProfile()],
});

describe('Settings in the whole app', () => {
  it('keeps the main sidebar, lets a chat row leave Settings, and marks the foot icon active', async () => {
    mockMatchMedia(() => true);
    const store = createIdxStore('w1');
    render(<App client={host()} store={store} />);
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    const before = screen.getByRole('navigation', { name: 'Sidebar' });
    act(() => { store.setState({ view: 'settings', settingsSection: 'labs' }); });
    expect(await screen.findByRole('region', { name: SETTINGS_NAV.copy.title })).toBeInTheDocument();
    expect(screen.getByRole('navigation', { name: 'Sidebar' })).toBe(before);
    expect(document.querySelector('[data-testid="sidebar-column"] [data-project-row]')).not.toBeNull();
    expect(screen.getByTestId('settings-button')).toHaveAttribute('aria-pressed', 'true');
    // the section list is inside the content sheet, beside the page
    expect(document.querySelector('[data-sheet] [data-testid="settings-nav"]')).not.toBeNull();
    const row = await waitFor(() => { const r = document.querySelector('[data-testid="sidebar-column"] [data-chat-row="s1"]'); expect(r).not.toBeNull(); return r as HTMLElement; });
    fireEvent.click(row.querySelector('button') ?? row);
    await waitFor(() => expect(store.getState().view).toBe('chat'), { timeout: 5000 });
    await waitFor(() => expect(screen.queryByRole('region', { name: SETTINGS_NAV.copy.title })).toBeNull());
  }, 20000);

  it('the page under Settings is inert, and the chat panel column is not drawn beside it', async () => {
    mockMatchMedia(() => true);
    const store = createIdxStore('w1');
    render(<App client={host()} store={store} />);
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    act(() => { store.setState({ view: 'chat', activeProjectId: 'p1', rightPanel: { open: true, tab: 'info' } }); });
    await waitFor(() => expect(document.querySelector('[data-details-column]')).not.toBeNull());
    act(() => { store.setState({ view: 'settings', settingsSection: 'general', settingsReturn: 'chat' }); });
    await screen.findByRole('region', { name: SETTINGS_NAV.copy.title });
    expect(document.querySelector('[data-details-column]')).toBeNull();
    expect(document.querySelector('main')).toHaveAttribute('inert');
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(store.getState().view).toBe('chat');
    await waitFor(() => expect(document.querySelector('[data-details-column]')).not.toBeNull());
    expect(document.querySelector('main')).not.toHaveAttribute('inert');
  });

  it('openSettings(section) lands on that section', async () => {
    mockMatchMedia(() => true);
    const store = createIdxStore('w1');
    render(<App client={host()} store={store} />);
    await waitFor(() => expect(document.querySelector('[data-project-row]')).not.toBeNull());
    act(() => { store.setState({ view: 'settings', settingsSection: 'labs' }); });
    await screen.findByRole('region', { name: SETTINGS_NAV.copy.title });
    await waitFor(() => expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Labs'));
  });
});
