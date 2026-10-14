import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectSwitcher, WindowMenuButton } from './WindowControls';

const mkp = (o: Parameters<typeof makeProject>[0]) => makeProject({ quick: false, kind: 'repo', ...o });
const state = {
  windowId: 'w1',
  activeProjectId: 'a',
  windowProjectIds: ['a', 'b'],
  projects: { a: mkp({ id: 'a', name: 'alpha' }), b: mkp({ id: 'b', name: 'beta' }), c: mkp({ id: 'c', name: 'site' }) },
  openByWindow: { w1: ['a', 'b'], w2: ['c'], w3: [] },
  windowLocks: { w2: true },
};

it('the switcher names the project in front, with its accent dot, and opens the quick switcher', async () => {
  const { user, store } = renderWithIdx(<ProjectSwitcher />, { state });
  const btn = screen.getByRole('button', { name: 'alpha: switch project' });
  expect(btn).toHaveTextContent('alpha');
  expect(btn.querySelector('[data-accent-dot]')).toHaveStyle({ backgroundColor: expect.stringMatching(/var\(--idx-project-[1-7]\)/) });
  await user.click(btn);
  expect(store.getState()).toMatchObject({ paletteOpen: true, paletteScope: 'switch' });
});
it('the switcher is absent on Home (no project in front)', () => {
  renderWithIdx(<ProjectSwitcher />, { state: { ...state, activeProjectId: null } });
  expect(screen.queryByRole('button', { name: /switch project/ })).toBeNull();
});
it('the window menu moves the project to another window (locked ones marked), to a new one, and offers the lock', async () => {
  const { user } = renderWithIdx(<WindowMenuButton />, { state });
  await user.click(screen.getByRole('button', { name: 'Window: move this project, lock' }));
  expect(await screen.findByRole('menuitem', { name: /site/ })).toHaveTextContent('Locked');
  expect(screen.getByRole('menuitem', { name: /New window/ })).toBeEnabled();
  expect(screen.getByRole('menuitem', { name: /Lock window to this project/ })).toHaveAttribute('aria-disabled', 'true');
  await user.click(screen.getByRole('menuitem', { name: /Window 3/ }));
  expect(pm().moveProject).toHaveBeenCalledWith('a', { kind: 'window', windowId: 'w3', index: Number.MAX_SAFE_INTEGER });
});
