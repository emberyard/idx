import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectsPage } from '../projects/ProjectsPage';

const state = { recentLoad: { status: 'ready' as const, error: null }, projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/code/idx' }) } };

describe('when a limit hits, from the project menu', () => {
  it('writes ask or automatic for this project, and Follow removes the key', async () => {
    let mode: Record<string, 'ask' | 'auto'> = { other: 'ask' };
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 0, limitOnHitByProject: mode }) as never,
      'settings.set': (p: { limitOnHitByProject?: Record<string, 'ask' | 'auto'> }) => { mode = p.limitOnHitByProject ?? mode; return { sandboxCleanupDays: 0 } as never; },
    } as never);
    const { user } = renderWithIdx(<ProjectsPage />, { state, client });
    const choose = async (name: RegExp) => {
      await user.click(await screen.findByRole('button', { name: 'Project actions: idx' }));
      await user.click(await screen.findByRole('menuitem', { name: /^When a limit hits/ }));
      await user.click(await screen.findByRole('menuitemcheckbox', { name }));
    };
    const lastSet = () => client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params;
    await choose(/^Automatic$/);
    await waitFor(() => expect(lastSet()).toEqual({ limitOnHitByProject: { other: 'ask', p1: 'auto' } }));
    await choose(/^Ask me first$/);
    await waitFor(() => expect(lastSet()).toEqual({ limitOnHitByProject: { other: 'ask', p1: 'ask' } }));
    await choose(/^Follow settings$/);
    await waitFor(() => expect(lastSet()).toEqual({ limitOnHitByProject: { other: 'ask' } }));
  });

  it('saves a fallback order for this project and drops the key when the list is emptied', async () => {
    let order: Record<string, unknown[]> = {};
    const client = createFakeHost({
      'settings.get': () => ({ sandboxCleanupDays: 0, limitFallbackByProject: order }) as never,
      'settings.set': (p: { limitFallbackByProject?: Record<string, unknown[]> }) => { order = p.limitFallbackByProject ?? order; return { sandboxCleanupDays: 0 } as never; },
    } as never);
    const { user } = renderWithIdx(<ProjectsPage />, { state, client });
    await user.click(await screen.findByRole('button', { name: 'Project actions: idx' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Fallback order/ }));
    await user.click(await screen.findByRole('button', { name: 'Add a wait' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ limitFallbackByProject: { p1: [{ kind: 'wait' }] } }));
    await user.click(await screen.findByRole('button', { name: 'Project actions: idx' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Fallback order/ }));
    await user.click(await screen.findByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'settings.set').at(-1)?.params).toEqual({ limitFallbackByProject: {} }));
  });
});
