import { NEEDS_YOU, SETTINGS_NAV } from '#config';
import { fireEvent, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { IdxState } from '../store/store';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { SettingsShell } from './SettingsView';

/**
 * Settings covers the whole window: its section list where the sidebar is, a header that leaves room for the window buttons and names the way
 * back, Esc goes back, and a chat that waits on the person is still counted in the header (the one Needs you list, through the attention bell).
 */
const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/code/site' }) };
const chat = (id: string, title: string) => makeSession({ id, projectId: 'p1', title, lastEventAt: now - 60_000, providerSessionId: `prov-${id}` });
const waiting = (): Partial<IdxState> => ({
  projects, activeProjectId: 'p1', windowProjectIds: ['p1'], live: { a: true, b: true }, liveKnown: true,
  activeSessionByProject: { p1: 'a' },
  sessions: { a: chat('a', 'Reads the logs'), b: chat('b', 'Which database?') },
  attention: [
    makeAttention({ sessionId: 'a', projectId: 'p1', kind: 'permission', since: now - 120_000 }),
    makeAttention({ sessionId: 'b', projectId: 'p1', kind: 'question', since: now - 60_000 }),
  ],
  permissions: { a: [makePermission({ id: 'r-a', sessionId: 'a', tool: 'Bash', input: { command: 'ls' }, ts: now - 60_000, risk: { level: 'safe', reason: 'reads' } })] },
});

describe('Settings over the whole window', () => {
  it('has its section list where the sidebar is and no dimmed app around it', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    const page = screen.getByRole('dialog', { name: SETTINGS_NAV.copy.title });
    expect(page).toHaveAttribute('data-size', 'window');
    expect(document.querySelector('[data-dialog-scrim]')).toBeNull();
    const slot = document.querySelector('[data-settings-nav-slot]') as HTMLElement;
    expect(slot.querySelector('[data-testid="settings-nav"]')).not.toBeNull();
  });

  it('names the way back after where the person was, and Esc goes back', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    const { store } = renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general', settingsReturn: 'projects' } });
    expect(screen.getByTestId('settings-back')).toHaveAccessibleName(SETTINGS_NAV.copy.backTo(SETTINGS_NAV.copy.places.projects!));
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(store.getState().view).toBe('projects');
  });

  it('keeps the window buttons clear: the header starts with their gap inside the app', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    (window as { idx?: unknown }).idx = {};
    try {
      renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
      const header = document.querySelector('[data-settings-header]') as HTMLElement;
      expect(header.firstElementChild).toHaveAttribute('data-traffic-inset');
    } finally { delete (window as { idx?: unknown }).idx; }
  });

  it('still shows how many chats need the person while it covers the window, and leads to them', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    const { store } = renderWithIdx(<SettingsShell />, { state: { ...waiting(), view: 'settings', settingsSection: 'general' } });
    const header = document.querySelector('[data-settings-header]') as HTMLElement;
    const link = header.querySelector('[data-testid="settings-needs-you"]') as HTMLElement;
    expect(link).toHaveTextContent(NEEDS_YOU.count(2));
    fireEvent.click(link);
    expect(store.getState().view).toBe('home');
  });

  it('says nothing about waiting chats while none waits', () => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: 1600 });
    renderWithIdx(<SettingsShell />, { state: { view: 'settings', settingsSection: 'general' } });
    expect(document.querySelector('[data-testid="settings-needs-you"]')).toBeNull();
  });
});
