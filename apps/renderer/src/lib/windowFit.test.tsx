import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { LAYOUT } from '#config';
import { ActivityPage } from '../activity/ActivityPage';
import { InboxPage } from '../inbox/InboxPage';
import { SettingsView } from '../settings/SettingsView';
import { TopBar } from '../shell/TopBar';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { PAGE_COLUMN_CENTER_CLASS, SETTINGS_ANCHOR_CLASS, TOPBAR_CHAT_SLOT_CLASS, WINDOW_FIT_LIVE_CHECKS } from './windowFit';

describe('window fit contract (IDX-1196)', () => {
  it('keeps the class strings that hold from the minimum window to a 4K-wide window', () => {
    expect(SETTINGS_ANCHOR_CLASS).toContain('ml-12');
    expect(SETTINGS_ANCHOR_CLASS).toContain('w-[calc(100%-3rem)]');
    expect(SETTINGS_ANCHOR_CLASS).toContain('min-w-0');
    expect(SETTINGS_ANCHOR_CLASS).not.toContain('mx-auto');
    expect(PAGE_COLUMN_CENTER_CLASS).toContain('mx-auto');
    expect(PAGE_COLUMN_CENTER_CLASS).toContain('max-w-chat-max');
    expect(PAGE_COLUMN_CENTER_CLASS).toContain('min-w-0');
    expect(TOPBAR_CHAT_SLOT_CLASS).toContain('min-w-0');
    expect(TOPBAR_CHAT_SLOT_CLASS).toContain('overflow-hidden');
    expect(TOPBAR_CHAT_SLOT_CLASS).not.toContain('min-w-40');
    expect(WINDOW_FIT_LIVE_CHECKS.length).toBeGreaterThan(0);
  });

  it('anchors settings to the left and keeps the column inside the pane', async () => {
    renderWithIdx(<SettingsView />, { client: createFakeHost({ 'settings.get': () => ({}) } as never), state: { view: 'settings', settingsSection: 'general' } });
    const col = await screen.findByTestId('settings-column');
    expect(col.style.maxWidth).toBe(`${LAYOUT.settingsColumnWidth}px`);
    for (const cls of SETTINGS_ANCHOR_CLASS.split(' ')) expect(col.className).toContain(cls);
    expect(col.className).not.toContain('mx-auto');
    expect(col.parentElement?.className).toContain('min-w-0');
  });

  it('centres the inbox column', () => {
    const project = makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', quick: false });
    renderWithIdx(<InboxPage />, {
      client: createFakeHost({ 'session.results': () => [] }),
      state: {
        connection: 'open',
        view: 'home',
        projects: { p1: project },
        windowProjectIds: ['p1'],
        sessions: { i: makeSession({ id: 'i', projectId: 'p1', status: 'working' }) },
      },
    });
    const column = screen.getByTestId('inbox-column');
    for (const cls of PAGE_COLUMN_CENTER_CLASS.split(' ')) expect(column.className).toContain(cls);
  });

  it('lets the top-bar chat slot shrink', () => {
    renderWithIdx(<TopBar strip={null} />, { state: { view: 'chat', sidebarOpen: true } });
    const slot = screen.getByTestId('topbar-chat');
    for (const cls of TOPBAR_CHAT_SLOT_CLASS.split(' ')) expect(slot.className).toContain(cls);
    expect(screen.getByRole('banner').className).toContain('overflow-x-clip');
  });

  it('keeps the activity column centred and able to shrink', async () => {
    renderWithIdx(<ActivityPage />, { client: createFakeHost({}), state: { view: 'activity' } });
    const column = await screen.findByTestId('activity-column');
    expect(column.style.maxWidth).toBe(`${LAYOUT.activityColumnWidth}px`);
    expect(column.className).toContain('mx-auto');
    expect(column.className).toContain('w-full');
    expect(column.className).toContain('min-w-0');
  });
});
