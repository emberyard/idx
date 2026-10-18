import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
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
