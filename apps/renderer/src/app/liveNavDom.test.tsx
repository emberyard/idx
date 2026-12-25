import { act, render, waitFor } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { mockMatchMedia } from '../test/media';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { createIdxStore } from '../store/store';
// The page functions the live suites run in the real app to get around (IDX-1433): scripts/live/nav.mjs wraps them.
// @ts-expect-error -- plain .mjs page functions (they are sent to the page as source text), untyped on purpose
import * as NAV from '../../../../scripts/live/nav-dom.mjs';

// Run each function the way nav.mjs sends it to the page: as source text, `(${fn})(args)`, with no module scope. A helper the function
// leans on outside its own body (a module-level function or constant) throws here exactly as it would in the live app.
type Fn = (...a: never[]) => unknown;
const inPage = <F extends Fn>(fn: F) => ((...args: Parameters<F>) => new Function(`return (${fn.toString()})(...arguments)`)(...args)) as F;
const { chatShown, closePanes, goChat, goNewChat, goSettings, leaveSettings, newChatShown, openPane, openProjects, settingsShown, where } =
  Object.fromEntries(Object.entries(NAV).map(([k, f]) => [k, inPage(f as Fn)])) as unknown as typeof NAV;

/**
 * IDX-1433: live suites used to click their way around by visible words, and every rename broke a dozen of them at once without
 * anyone noticing. They now navigate through scripts/live/nav-dom.mjs (the Dev window's store, actions and data attributes). This runs
 * those same functions on the real App with the Dev test hook mounted, so a store, action or marker change that would break the live
 * suites fails here first.
 */

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
vi.mock('../lib/productName', () => ({ productName: () => 'IDX Dev' }));
const { App } = await import('./App');

const host = () => createFakeHost({
  'project.list': () => [makeProject({ id: 'p1', name: 'idx', kind: 'repo' }), makeProject({ id: 'p2', name: 'site', kind: 'repo' })],
  'window.list': () => [{ id: 'w1', bounds: { x: 0, y: 0, width: 1, height: 1 }, projectIds: ['p1'], activeProjectId: 'p1', layout: {} } as never],
  'session.list': ({ projectId }) => (projectId === 'p2' ? [makeSession({ id: 's2', projectId: 'p2', title: 'Deploy' })] : [makeSession({ id: 's1', projectId: 'p1', title: 'Fix it' })]),
  'profile.list': () => [makeProfile()],
});

const ev = <T,>(fn: () => T): T => { let out!: T; act(() => { out = fn(); }); return out; };

describe('live navigation (scripts/live/nav-dom.mjs) on the real App', () => {
  it('opens a chat in a project that is not a tab, a pane, Settings by target id, and New chat drafts, by store and data attributes only', async () => {
    mockMatchMedia(() => true);
    render(<App client={host()} store={createIdxStore('w1')} />);
    await waitFor(() => expect(where().ready).toBe(true));
    await waitFor(() => expect(Object.keys((window as never as { __idxTest: { getState: () => { sessions: object } } }).__idxTest.getState().sessions)).toContain('s1'));

    expect(ev(() => goChat('s1'))).toEqual({ ok: true, projectId: 'p1' });
    await waitFor(() => expect(chatShown('s1')).toBe(true));
    expect(where()).toMatchObject({ view: 'chat', projectId: 'p1', sessionId: 's1', composer: true });

    expect(ev(() => openPane('files'))).toEqual({ ok: true });
    await waitFor(() => expect(where().panes).toEqual(['files']));
    expect(ev(() => openPane('diff'))).toEqual({ ok: true });
    await waitFor(() => expect(where().panes).toEqual(['files'])); // ticket 1930: Changes is a view inside Files
    expect(ev(() => closePanes()).closed).toBe(1);
    await waitFor(() => expect(where().panes).toEqual([]));

    ev(() => goSettings('profiles'));
    await waitFor(() => expect(settingsShown('profiles')).toBe(true), { timeout: 8000 }); // Settings is a lazy chunk
    expect(where().settingsSection).toBe('profiles');
    ev(() => leaveSettings());
    await waitFor(() => expect(where().view).not.toBe('settings'));

    ev(() => goNewChat('p1'));
    await waitFor(() => expect(newChatShown()).toBe(true));
    ev(() => goNewChat(null));
    await waitFor(() => expect(newChatShown()).toBe(true));
    expect(where().projectId).toBeNull();
  });

  it('a chat of a project not loaded yet opens with its project id; unknown ids answer with a reason, never a throw', async () => {
    mockMatchMedia(() => true);
    render(<App client={host()} store={createIdxStore('w1')} />);
    await waitFor(() => expect(where().ready).toBe(true));
    expect(ev(() => openProjects())).toBeGreaterThanOrEqual(2);
    expect(goChat('s2')).toMatchObject({ ok: false }); // its project's chats are not loaded yet: the reason says to pass the project
    expect(ev(() => goChat('s2', 'p2'))).toEqual({ ok: true, projectId: 'p2' });
    await waitFor(() => expect(chatShown('s2')).toBe(true));
    expect(where()).toMatchObject({ projectId: 'p2', sessionId: 's2' });
    expect(goChat('nope')).toMatchObject({ ok: false });
    expect(goNewChat('nope')).toMatchObject({ ok: false });
  });
});
