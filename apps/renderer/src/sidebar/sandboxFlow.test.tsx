import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ACTION_COPY, SANDBOX_NAMING } from '@idx/protocol/config';
import { makeProject } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { Sidebar } from './Sidebar';

// ticket 1837: New sandbox opens the sandbox with a default name, its row in rename; double-click a project row renames it.
const state = () => ({
  recentLoad: { status: 'ready' as const, error: null },
  projects: { a: makeProject({ id: 'a', name: 'Alpha', kind: 'repo', path: '/a', createdAt: Date.now() }), b: makeProject({ id: 'b', name: 'Beta', kind: 'repo', path: '/b', createdAt: Date.now() }), s1: makeProject({ id: 's1', name: 'Sandbox 1', kind: 'sandbox', quick: false, path: '/s1' }) },
  sessions: {}, activeProjectId: 'a', windowProjectIds: ['a', 'b', 's1'], attention: [],
});
const rowOf = (id: string) => document.querySelector<HTMLElement>(`[data-project-row="${id}"]`)!;

describe('ticket 1837: sandbox naming', () => {
  it('the default name is the next free number', () => {
    expect(SANDBOX_NAMING.defaultName(2)).toBe('Scratch 2');
    expect(SANDBOX_NAMING.numberOf('Sandbox 7')).toBe(7);
    expect(SANDBOX_NAMING.numberOf('Sandbox ideas')).toBeNull();
  });

  it('New sandbox asks the host for "Scratch 2" when "Sandbox 1" exists, opens it, and opens its row in rename', async () => {
    const client = createFakeHost({ 'project.createSandbox': (p: unknown) => makeProject({ id: 's2', name: (p as { name: string }).name, kind: 'sandbox', quick: false, path: '/s2', createdAt: Date.now() }) } as never);
    const { user, store } = renderWithIdx(<Sidebar />, { client, state: state() as never });
    const before = store.getState().composerFocus;
    await user.click(screen.getByTestId('projects-head-menu'));
    await user.click(await screen.findByRole('menuitem', { name: new RegExp(ACTION_COPY.newSandbox) }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'project.createSandbox')?.params).toMatchObject({ name: 'Scratch 2', asProject: true }));
    await waitFor(() => expect(store.getState().activeProjectId).toBe('s2'));
    expect(store.getState().activeSessionByProject.s2 ?? null).toBeNull(); // a draft: no chat yet
    expect(client.calls.some((c) => c.method === 'session.create')).toBe(false);
    expect(store.getState().composerFocus).toBeGreaterThan(before);
    const field = await within(rowOf('s2')).findByTestId('inline-edit');
    expect(field).toHaveValue('Scratch 2');
    expect(field).toHaveFocus();
    expect((field as HTMLInputElement).selectionStart).toBe(0);
    expect((field as HTMLInputElement).selectionEnd).toBe('Scratch 2'.length);
  });

  it('typing names it (Enter renames) and the caret goes to the message box; Esc keeps the default', async () => {
    const client = createFakeHost({ 'project.rename': (p: unknown) => makeProject({ id: 's1', name: (p as { name: string }).name, kind: 'sandbox', quick: false, path: '/s1' }) } as never);
    const { user, store } = renderWithIdx(<Sidebar />, { client, state: { ...state(), renamingProjectId: 's1' } as never });
    const before = store.getState().composerFocus;
    await user.keyboard('Pricing page{Enter}');
    await waitFor(() => expect(client.calls.find((c) => c.method === 'project.rename')?.params).toMatchObject({ projectId: 's1', name: 'Pricing page' }));
    expect(store.getState().renamingProjectId).toBeNull();
    expect(store.getState().composerFocus).toBeGreaterThan(before);
    expect(screen.queryByTestId('inline-edit')).toBeNull();
  });

  it('Esc keeps the default name and still hands the caret to the message box', async () => {
    const { user, store, client } = renderWithIdx(<Sidebar />, { state: { ...state(), renamingProjectId: 's1' } as never });
    const before = store.getState().composerFocus;
    await user.keyboard('{Escape}');
    expect(client.calls.some((c) => c.method === 'project.rename')).toBe(false);
    expect(store.getState().renamingProjectId).toBeNull();
    expect(store.getState().composerFocus).toBeGreaterThan(before);
  });
});

describe('ticket 1837: double-click a project row', () => {
  it('opens the name field with the whole name selected; Enter renames through project.rename', async () => {
    const client = createFakeHost({ 'project.rename': (p: unknown) => makeProject({ id: 'b', name: (p as { name: string }).name, kind: 'repo', path: '/b' }) } as never);
    const { user } = renderWithIdx(<Sidebar />, { client, state: state() as never });
    expect(screen.queryByTestId('inline-edit')).toBeNull();
    await user.dblClick(rowOf('b').querySelector<HTMLElement>('[data-project-open]')!);
    const field = await screen.findByTestId('inline-edit');
    expect(field).toHaveValue('Beta');
    await user.keyboard('Website{Enter}');
    await waitFor(() => expect(client.calls.find((c) => c.method === 'project.rename')?.params).toMatchObject({ projectId: 'b', name: 'Website' }));
  });

  it('a single click does not open the field', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: state() as never });
    await user.click(rowOf('b').querySelector<HTMLElement>('[data-project-open]')!);
    expect(screen.queryByTestId('inline-edit')).toBeNull();
  });
});
