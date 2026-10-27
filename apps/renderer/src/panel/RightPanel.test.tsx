import { act, screen } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { makeProject } from '../test/fixtures';
import { getPreloadMock } from '../test/preloadMock';
import { usePanelPopOut } from './panelPopOut';
import { renderWithIdx } from '../test/render';
import { RightPanel } from './RightPanel';

it('switches tabs and closes', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { rightPanel: { open: true, tab: 'files' } } });
  expect(screen.getByRole('tabpanel')).toHaveTextContent('files view');
  await user.click(screen.getByRole('tab', { name: 'Diff' }));
  expect(store.getState().rightPanel.tab).toBe('diff');
  expect(screen.getByRole('tabpanel')).toHaveTextContent('diff view');
  await user.click(screen.getByRole('button', { name: 'Close panel' }));
  expect(store.getState().rightPanel.open).toBe(false);
});

it('the header button maximizes and restores the panel (audit Later)', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user, store } = renderWithIdx(<RightPanel views={views} />, { state: { rightPanel: { open: true, tab: 'files' } } });
  await user.click(screen.getByRole('button', { name: 'Maximize panel' }));
  expect(store.getState().panelMaximized).toBe(true);
  await user.click(screen.getByRole('button', { name: 'Restore panel' }));
  expect(store.getState().panelMaximized).toBe(false);
});

// ticket 639 (ticket 530): one Pop out, in the panel header, the same place on every tab; shown only when the tab has something to pop out.
it('one Pop out in the header for what the tab shows; none on a tab with nothing to pop out', async () => {
  const views = { files: <p>files view</p>, browser: <p>browser view</p>, diff: <p>diff view</p>, terminal: <p>terminal view</p>, details: <p>details view</p> };
  const { user } = renderWithIdx(<RightPanel views={views} />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, rightPanel: { open: true, tab: 'diff' } } });
  await user.click(screen.getByRole('button', { name: 'Pop out to new window' }));
  expect(getPreloadMock().views.popOut).toHaveBeenCalledWith({ kind: 'diff', projectId: 'p1', ref: {} });
  expect(screen.getAllByRole('button', { name: 'Pop out to new window' })).toHaveLength(1);
  await user.click(screen.getByRole('tab', { name: 'Details' }));
  expect(screen.queryByRole('button', { name: 'Pop out to new window' })).toBeNull();
  const run = vi.fn();
  act(() => usePanelPopOut.getState().set('details', run));
  await user.click(screen.getByRole('button', { name: 'Pop out to new window' }));
  expect(run).toHaveBeenCalledOnce();
  act(() => usePanelPopOut.getState().set('details', null));
});
