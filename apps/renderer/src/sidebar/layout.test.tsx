import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, sanitizePrefs, usePrefs } from '../theme/prefs';
import { SettingsView } from '../settings/SettingsView';
import { Sidebar } from './Sidebar';

/** ticket 617 PR2: show / hide, folds, section order, row details off by default (in the hover text), Settings ▸ Sidebar with Reset. */
const now = Date.now();
const projects = { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' }), p2: makeProject({ id: 'p2', name: 'web', kind: 'repo', path: '/code/web' }) };
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', kind: 'grok', createdAt: now, lastEventAt: now }),
  b: makeSession({ id: 'b', projectId: 'p2', title: 'Hero copy', createdAt: now - 1000, lastEventAt: now - 1000 }),
};
const state = { recentLoad: { status: 'ready' as const, error: null }, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], sessionsLoad: { p1: { status: 'ready' as const, error: null } } };
const sections = () => [...document.querySelectorAll('[data-sidebar-section]')].map((e) => e.getAttribute('data-sidebar-section'));

beforeEach(() => { localStorage.clear(); usePrefs.setState({ ...DEFAULT_PREFS }); });

describe('sidebar layout (ticket 617)', () => {
  it('row details are off by default and their words are in the row hover text', () => {
    renderWithIdx(<Sidebar />, { state });
    const row = document.querySelector('[data-chat-row="a"]')!;
    expect(row.querySelectorAll('[data-cli-mark]')).toHaveLength(1);
    expect(row.querySelector('button')!.getAttribute('aria-description')).toMatch(/Fix login · .*Grok/);
  });

  it('design v5: Projects and Recents are fixed parts: Settings has no switch to hide them, and old saved switches change nothing', () => {
    usePrefs.setState({ ...DEFAULT_PREFS, ...sanitizePrefs({ sidebarItems: { chats: false, openProjects: false } }) });
    renderWithIdx(<><Sidebar /><SettingsView /></>, { state: { ...state, view: 'settings', settingsSection: 'appearance' } });
    expect(sections()).toContain('other-projects');
    expect(screen.queryByRole('switch', { name: /Sidebar: / })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Sidebar sections: more' })).toBeNull();
    expect(screen.queryByRole('switch', { name: /project tabs/i })).toBeNull();
  });

  it('design v5: the sections are Pinned (when something is pinned), Projects, then Recents, in that order, whatever an old saved section order says', () => {
    const quick = { q1: makeProject({ id: 'q1', name: 'chat-q1', kind: 'sandbox' }) };
    usePrefs.setState({ ...DEFAULT_PREFS, ...sanitizePrefs({ sidebarOrder: ['chats', 'thisProject', 'openProjects'] }) });
    renderWithIdx(<Sidebar />, { state: { ...state, projects: { ...projects, ...quick }, sessions: { ...sessions, q: makeSession({ id: 'q', projectId: 'q1', title: 'Quick one', createdAt: now, lastEventAt: now }) } } });
    expect(sections()).toEqual(['other-projects', 'quick-chats']);
  });

  it('design v5: a project folds its chats from its row, remembered per project; the row stays', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state });
    expect(document.querySelector('[data-project-row="p1"] [data-chat-row="a"]')).not.toBeNull();
    await user.click(document.querySelector('[data-project-row="p1"] [data-project-open]') as HTMLElement);
    expect(document.querySelector('[data-project-row="p1"] [data-chat-row="a"]')).toBeNull();
    expect(document.querySelector('[data-project-row="p1"]')).not.toBeNull();
    expect(store.getState().nav.expanded).not.toContain('p1');
  });

  it('a mouse click on a section header never leaves a focus ring mark; a key press clears the pointer mark', () => {
    renderWithIdx(<Sidebar />, { state });
    const b = document.querySelector('[data-section-head="projects-head"] button') as HTMLElement;
    fireEvent.pointerDown(b);
    expect(b).toHaveAttribute('data-pointer');
    fireEvent.keyDown(b, { key: 'ArrowDown' });
    expect(b).not.toHaveAttribute('data-pointer');
  });
});
