import { act, screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PROJECT_CLOSE } from '#config';
import { makeAttention, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useToasts } from '../ui/Toast';
import { DEFAULT_NAV } from '../store/nav';
import { Sidebar } from './Sidebar';
import { ProjectStrip } from '../shell/ProjectStrip';
import { CloseProjectDialog, useCloseConfirm } from '../shell/closeProjectConfirm';
import { stripProjectIds } from '../store/selectors';

const now = Date.now();
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const projects = {
  p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx', lastOpenedAt: 30, quick: false }),
  p2: makeProject({ id: 'p2', name: 'website', kind: 'repo', path: '/code/website', lastOpenedAt: 20, quick: false }),
  p3: makeProject({ id: 'p3', name: 'notes', kind: 'repo', path: '/code/notes', lastOpenedAt: 10, quick: false }),
};
const sessions = {
  a: makeSession({ id: 'a', projectId: 'p1', title: 'Fix login', lastEventAt: now - 1000, lastActivityAt: now - 1000 }),
  c: makeSession({ id: 'c', projectId: 'p2', title: 'Hero copy', lastEventAt: now - 5000, lastActivityAt: now - 5000 }),
  n: makeSession({ id: 'n', projectId: 'p3', title: 'Meeting notes', lastEventAt: now - 2000, lastActivityAt: now - 2000 }),
};
const state = { ...ready, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: 'a' } };
afterEach(() => useCloseConfirm.getState().close());
const rowsOf = () => [...document.querySelectorAll('[data-sidebar-section="other-projects"] [data-project-row]')].map((e) => e.getAttribute('data-project-row'));

describe('ticket 1841: only the project you are in has the strong name', () => {
  it('the front project row carries the strong title classes; the others do not', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, view: 'chat', windowProjectIds: ['p1', 'p2', 'p3'] } });
    const cls = (id: string) => document.querySelector(`[data-project-row="${id}"] [data-project-open]`)?.className ?? '';
    expect(cls('p1')).toContain('project-title');
    expect(cls('p2')).not.toContain('project-title');
    expect(cls('p2')).not.toContain('text-foreground-strong');
    expect(cls('p3')).not.toContain('project-title');
  });
});

describe('ticket 415: the sidebar lists open projects only', () => {
  it('design v5: shows the tabbed projects in the strip order, the one in front included; a project that is not open is not listed even when active', () => {
    renderWithIdx(<Sidebar />, { state: { ...state, windowProjectIds: ['p3', 'p1', 'p2'] } });
    expect(rowsOf()).toEqual(['p3', 'p1', 'p2']);
    expect(screen.getByRole('region', { name: 'Projects' })).toBeInTheDocument();
  });

  it('the strip and the sidebar show the same set in the same order, in Recent and in Manual', () => {
    const s = { ...state, windowProjectIds: ['p2', 'p3', 'p1'], activeProjectId: null };
    const { store } = renderWithIdx(<><ProjectStrip /><Sidebar /></>, { state: s });
    const tabs = () => screen.getAllByRole('tab').filter((t) => t.hasAttribute('data-strip-tab')).map((t) => t.getAttribute('data-strip-tab'));
    expect(tabs()).toEqual(rowsOf());
    act(() => store.getState().nav.projectSort === null && store.setState({ nav: { ...store.getState().nav, projectSort: 'manual', order: { projects: ['p1', 'p3'], chats: {} } } }));
    expect(tabs()).toEqual(rowsOf());
    expect(tabs()[0]).toBe('p1');
  });

  it('closing a tab removes the project from the sidebar at once and shows Closed <name> with Undo (8 s); Undo puts it back in place', async () => {
    const { user, store } = renderWithIdx(<><ProjectStrip /><Sidebar /></>, { state: { ...state, windowProjectIds: ['p1', 'p2', 'p3'] } });
    await user.click(screen.getByRole('button', { name: 'Close website' }));
    expect(rowsOf()).toEqual(['p1', 'p3']);
    expect(stripProjectIds(store.getState().windowProjectIds, store.getState().projects)).toEqual(['p1', 'p3']);
    const t = useToasts.getState().items.find((i) => i.title === PROJECT_CLOSE.copy.toast('website'));
    expect(t).toBeDefined();
    expect(t?.durationMs).toBe(PROJECT_CLOSE.undoToastMs);
    expect(store.getState().sessions.c).toBeDefined(); // chats and rows stay
    act(() => t!.action!.onClick());
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2', 'p3']);
    expect(rowsOf()).toEqual(['p1', 'p2', 'p3']);
  });

  it('closing a project with a working or waiting chat asks once (listing the chats); nothing closes until confirmed, then Undo is offered', async () => {
    const busy = { ...sessions, c: { ...sessions.c, status: 'working' as const } };
    const { user, store } = renderWithIdx(<><ProjectStrip /><Sidebar /><CloseProjectDialog /></>, { state: { ...state, sessions: busy, windowProjectIds: ['p1', 'p2'] } });
    await user.click(screen.getByRole('button', { name: 'Close website' }));
    expect(store.getState().windowProjectIds).toEqual(['p1', 'p2']);
    expect(useCloseConfirm.getState().pending).toEqual({ projectId: 'p2', chats: ['Hero copy'] });
    expect(await screen.findByTestId('close-project-confirm')).toHaveTextContent('Hero copy');
    expect(screen.getByRole('button', { name: PROJECT_CLOSE.copy.confirmKeep })).toHaveFocus(); // Cancel is the default
    await user.click(screen.getByRole('button', { name: PROJECT_CLOSE.copy.confirmClose }));
    expect(store.getState().windowProjectIds).toEqual(['p1']);
    expect(rowsOf()).toEqual(['p1']);
    expect(useToasts.getState().items.some((i) => i.title === PROJECT_CLOSE.copy.toast('website') && i.action?.label === 'Undo')).toBe(true);
  });

  it('design v5: a chat that needs you or works in a CLOSED project is not listed in the sidebar (the status strip and the Inbox count it; All chats lists it)', () => {
    const working = { ...sessions, n: { ...sessions.n, status: 'working' as const } };
    renderWithIdx(<Sidebar />, { state: { ...state, sessions: working, attention: [makeAttention({ sessionId: 'c', projectId: 'p2', kind: 'permission', since: now })], windowProjectIds: ['p1'] } });
    expect(rowsOf()).toEqual(['p1']);
    // ticket 1563: Needs you lists the waiting chat (its row reopens the project); the project list does not.
    expect(within(screen.getByRole('region', { name: 'Next up' })).getAllByRole('button').length).toBeGreaterThan(0);
    expect(document.querySelector('[data-closed-running]')).toBeNull();
    expect(document.querySelector('[data-open-projects-empty]')).toBeNull();
  });

  it('with nothing else open it says so; the Projects list button is the one way to the full list (ticket 456: no Go to project… / All projects… rows or menu copies)', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...state, windowProjectIds: ['p1'] } });
    // ticket 817: with a project in front the empty list says nothing (Projects above and ⌘P open more).
    expect(document.querySelector('[data-open-projects-empty]')).toBeNull();
    expect(document.querySelector('[data-open-project]')).toBeNull();
    expect(document.querySelector('[data-all-projects]')).toBeNull();
    expect(screen.queryByRole('button', { name: /All projects/ })).toBeNull();
    await user.click(screen.getByTestId('projects-head-menu'));
    await user.click(await screen.findByRole('menuitem', { name: /Projects/ }));
    expect(store.getState().view).toBe('projects');
  });
});

describe('ticket 415: migration', () => {
  it('a legacy window keeps the projects its sidebar listed open, once, with one quiet note', () => {
    const legacy = { ...state, windowProjectIds: ['p1'], nav: { ...DEFAULT_NAV, sidebarOpenOnly: false } };
    const { store } = renderWithIdx(<Sidebar />, { state: legacy });
    expect(store.getState().windowProjectIds).toEqual(expect.arrayContaining(['p1', 'p2', 'p3']));
    expect(store.getState().nav.sidebarOpenOnly).toBe(true);
    expect(rowsOf().sort()).toEqual(['p1', 'p2', 'p3']);
    expect(useToasts.getState().items.some((i) => i.title === PROJECT_CLOSE.copy.migrated)).toBe(true);
  });

  it('a window that already migrated (or a brand-new one) opens nothing', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: { ...state, windowProjectIds: ['p1'] } });
    expect(store.getState().windowProjectIds).toEqual(['p1']);
  });

  it('Close confirm store is idle by default', () => {
    expect(useCloseConfirm.getState().pending).toBeNull();
  });
});
