import { SIDEBAR_LAYOUT } from '#config';
import { fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, parseSidebarOrder, usePrefs } from '../theme/prefs';
import { SettingsView } from '../settings/SettingsView';
import { moveSection } from './layout';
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

describe('sidebar layout (pure)', () => {
  it('moving a section returns the stored form (null = default order); a saved order is cleaned and completed', () => {
    expect(moveSection(SIDEBAR_LAYOUT.movable, 'openProjects', -1)).toEqual(['thisProject', 'openProjects', 'chats']);
    expect(moveSection(['thisProject', 'openProjects', 'chats'], 'openProjects', 1)).toBeNull();
    expect(moveSection(SIDEBAR_LAYOUT.movable, 'thisProject', -1)).toBeNull(); // already first
    expect(parseSidebarOrder(['openProjects', 'junk', 'openProjects'])).toEqual(['openProjects', 'thisProject', 'chats']);
    expect(parseSidebarOrder('x')).toBeNull();
  });
});

describe('sidebar layout (ticket 617)', () => {
  it('row details are off by default and their words are in the row hover text', () => {
    renderWithIdx(<Sidebar />, { state });
    const row = document.querySelector('[data-chat-row="a"]')!;
    expect(row.querySelectorAll('[data-cli-mark]')).toHaveLength(1);
    expect(row.querySelector('button')!.getAttribute('aria-description')).toMatch(/Fix login · .*Grok/);
  });

  it('right-click a section header: Hide this hides it; Settings shows it again; Reset restores every default', async () => {
    const { user } = renderWithIdx(<><Sidebar /><SettingsView /></>, { state: { ...state, view: 'settings', settingsSection: 'appearance' } });
    expect(sections()).toContain('other-projects');
    const head = document.querySelector('[data-sidebar-section="other-projects"] [data-fold-head]')!;
    fireEvent.contextMenu(head);
    await user.click(screen.getByRole('menuitem', { name: SIDEBAR_LAYOUT.copy.hide('Open projects') }));
    expect(sections()).not.toContain('other-projects');
    expect(usePrefs.getState().sidebarItems).toEqual({ openProjects: false });
    await user.click(document.querySelector('[data-advanced-toggle="appearance"]')!);
    const box = screen.getByRole('switch', { name: 'Sidebar: Open projects' });
    expect(box).not.toBeChecked();
    await user.click(box);
    expect(sections()).toContain('other-projects');
    expect(document.querySelectorAll('[data-chat-row="a"] [data-cli-mark]')).toHaveLength(1);
    await user.click(screen.getByRole('switch', { name: 'agent mark on chat rows' }));
    // The mark stays on the row. Hiding it would leave a chat with no CLI.
    expect(document.querySelectorAll('[data-chat-row="a"] [data-cli-mark]')).toHaveLength(1);
    await user.click(screen.getByRole('button', { name: 'Sidebar sections: more' }));
    await user.click(screen.getByRole('menuitem', { name: 'Reset sidebar' }));
    expect(usePrefs.getState().sidebarItems).toEqual({});
    expect(document.querySelectorAll('[data-chat-row="a"] [data-cli-mark]')).toHaveLength(1);
  });

  it('Move section up / down from the header menu reorders the sections and is remembered', async () => {
    // ticket 879: No project is only drawn when it holds a chat, so this window has one.
    const quick = { q1: makeProject({ id: 'q1', name: 'chat-q1', kind: 'sandbox' }) };
    const { user } = renderWithIdx(<Sidebar />, { state: { ...state, projects: { ...projects, ...quick }, sessions: { ...sessions, q: makeSession({ id: 'q', projectId: 'q1', title: 'Quick one', createdAt: now, lastEventAt: now }) } } });
    expect(sections().filter((x) => x !== 'needs-you')).toEqual(['this-project', 'quick-chats', 'other-projects']);
    fireEvent.contextMenu(document.querySelector('[data-sidebar-section="other-projects"] [data-fold-head]')!);
    await user.click(screen.getByRole('menuitem', { name: SIDEBAR_LAYOUT.copy.moveUp }));
    expect(sections()).toEqual(['this-project', 'other-projects', 'quick-chats']);
    expect(usePrefs.getState().sidebarOrder).toEqual(['thisProject', 'openProjects', 'chats']);
    fireEvent.contextMenu(document.querySelector('[data-sidebar-section="this-project"] [data-section-head]')!);
    const menu = screen.getByRole('menu');
    expect(within(menu).queryByRole('menuitem', { name: /^Hide/ })).toBeNull(); // This project cannot be hidden
    expect(within(menu).getByRole('menuitem', { name: SIDEBAR_LAYOUT.copy.moveUp })).toHaveAttribute('aria-disabled', 'true');
  });

  it('This project folds its chats from its header, remembered; the project line stays', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state });
    expect(document.querySelector('[data-this-project] [data-chat-row="a"]')).not.toBeNull();
    await user.click(within(document.querySelector('[data-sidebar-section="this-project"] [data-section-head]') as HTMLElement).getByRole('button'));
    expect(document.querySelector('[data-this-project] [data-chat-row="a"]')).toBeNull();
    expect(document.querySelector('[data-this-project-row]')).not.toBeNull();
    expect(usePrefs.getState().sidebarFolds).toEqual({ thisProject: false });
  });

  it('a mouse click on a section header never leaves a focus ring mark; a key press clears the pointer mark', () => {
    renderWithIdx(<Sidebar />, { state });
    const b = document.querySelector('[data-sidebar-section="other-projects"] [data-fold-head] button') as HTMLElement;
    fireEvent.pointerDown(b);
    expect(b).toHaveAttribute('data-pointer');
    fireEvent.keyDown(b, { key: 'ArrowDown' });
    expect(b).not.toHaveAttribute('data-pointer');
  });
});
