import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_NAV } from '../store/nav';
import { DEFAULT_PREFS, sanitizePrefs, usePrefs } from '../theme/prefs';
import { SIDEBAR_ITEM_IDS } from '#config';
import { SettingsView } from '../settings/SettingsView';
import { Sidebar } from './Sidebar';
import { itemShown } from './layout';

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

describe('IDX-1680: retired sidebar parts', () => {
  it('Your reply filter and Second line are not parts any more; a stored value for them is ignored, not a crash', () => {
    expect(SIDEBAR_ITEM_IDS).not.toContain('turnFilter');
    expect(SIDEBAR_ITEM_IDS).not.toContain('rowMeta');
    const stored = sanitizePrefs({ ...DEFAULT_PREFS, sidebarItems: { turnFilter: true, rowMeta: true, modeBadge: false } } as never);
    expect(stored.sidebarItems).toEqual({});
    expect(SIDEBAR_ITEM_IDS).not.toContain('modeBadge'); // ticket 1756: no mode badge on chat rows
  });
});

describe('sidebar highlights: one calm language', () => {
  it('the chat in front is the kit selected fill, never an outline; an empty project line is a quiet secondary line', () => {
    const empty = { p3: makeProject({ id: 'p3', name: 'empty', kind: 'repo', path: '/code/empty' }) };
    const quick = { q1: makeProject({ id: 'q1', name: 'chat-q1', kind: 'sandbox' }) };
    const st = { ...state, projects: { ...projects, ...empty, ...quick }, windowProjectIds: ['p1', 'p2', 'p3'], activeProjectId: 'q1',
      sessions: { ...sessions, q: makeSession({ id: 'q', projectId: 'q1', title: 'Quick one', createdAt: now, lastEventAt: now }) } };
    renderWithIdx(<Sidebar />, { state: { ...st, nav: { ...DEFAULT_NAV, expanded: ['p1', 'p3'] } } });
    for (const el of document.querySelectorAll('nav [data-chat-row] > button')) {
      expect(el.className).not.toMatch(/inset-ring|outline-|\bborder\b/);
      expect(el.className).not.toContain('bg-card');
    }
    const front = document.querySelector('[data-quick-chat] > button, [data-chat-row="q"] > button') as HTMLElement | null;
    if (front) expect(front).toHaveAttribute('data-selected', 'true');
    const line = document.querySelector('[data-new-chat-in="p3"]') as HTMLElement;
    expect(line.className).toContain('[&_[data-row-title]]:text-sidebar-subtle-foreground');
  });

  it('no sidebar source draws an outline or an inset ring around a row', () => {
    for (const f of ['SessionRow.tsx', 'ChatsList.tsx', 'ProjectRow.tsx']) expect(readFileSync(join(__dirname, f), 'utf8')).not.toContain('inset-ring');
  });
});

describe('IDX-1593: the agent mark on chat rows', () => {
  it('never set reads Off (ticket 2019: only other agents are marked); a stored choice stays', () => {
    expect(itemShown({ sidebarItems: {} }, 'cliMark')).toBe(false);
    expect(itemShown({ sidebarItems: { cliMark: true } }, 'cliMark')).toBe(true);
    expect(itemShown({ sidebarItems: { cliMark: false } }, 'cliMark')).toBe(false);
    expect(sanitizePrefs({ sidebarItems: { cliMark: false } }).sidebarItems).toEqual({ cliMark: false });
  });
});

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
    // ticket 1563: one column; ticket 1746: Projects then Chats without a project; an old saved section order changes nothing.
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

  it('the focus ring in the sidebar is for the keyboard only: it needs the keyboard mark on the page (Tab or a list key), a pointer press clears it', () => {
    renderWithIdx(<Sidebar />, { state });
    const root = document.documentElement;
    const b = document.querySelector('[data-section-head="projects-head"] button') as HTMLElement;
    fireEvent.pointerDown(b);
    expect(root).not.toHaveAttribute('data-focus-kbd');
    fireEvent.keyDown(b, { key: 'ArrowDown' });
    expect(root).toHaveAttribute('data-focus-kbd');
    fireEvent.pointerDown(b);
    expect(root).not.toHaveAttribute('data-focus-kbd');
    expect(readFileSync(join(__dirname, '..', 'styles.css'), 'utf8')).toContain("html:not([data-focus-kbd]) nav[aria-label='Sidebar'] :focus-visible { outline: none; }");
  });

});
