import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DropdownMenu, Button } from '../ui';
import { useWindowMenuEntries } from './WindowControls';

const mkp = (o: Parameters<typeof makeProject>[0]) => makeProject({ quick: false, kind: 'repo', ...o });
/** The rows now sit in the header's more menu (IDX-1160); this stands in for it. */
function WindowMenuButton() {
  const build = useWindowMenuEntries();
  return <DropdownMenu label="Window" entries={build ? build() : []} trigger={(p) => <Button {...p} aria-label="Window: move this project, lock">Window</Button>} />;
}
const state = {
  windowId: 'w1',
  activeProjectId: 'a',
  windowProjectIds: ['a', 'b'],
  projects: { a: mkp({ id: 'a', name: 'alpha' }), b: mkp({ id: 'b', name: 'beta' }), c: mkp({ id: 'c', name: 'site' }) },
  openByWindow: { w1: ['a', 'b'], w2: ['c'], w3: [] },
  windowLocks: { w2: true },
};

it('the window menu moves the project to another window (locked ones marked), to a new one, and offers the lock', async () => {
  const { user } = renderWithIdx(<WindowMenuButton />, { state });
  await user.click(screen.getByRole('button', { name: 'Window: move this project, lock' }));
  expect(await screen.findByRole('menuitem', { name: /site/ })).toHaveTextContent('Locked');
  expect(screen.getByRole('menuitem', { name: /New window/ })).toBeEnabled();
  expect(screen.getByRole('menuitem', { name: /Lock window to this project/ })).toHaveAttribute('aria-disabled', 'true');
  await user.click(screen.getByRole('menuitem', { name: /Window 3/ }));
  expect(pm().moveProject).toHaveBeenCalledWith('a', { kind: 'window', windowId: 'w3', index: Number.MAX_SAFE_INTEGER });
});

it('ticket 719: a detached window offers Re-attach', async () => {
  const { user } = renderWithIdx(<WindowMenuButton />, { state: { ...state, windowRole: 'detached' } });
  await user.click(screen.getByRole('button', { name: 'Window: move this project, lock' }));
  await user.click(await screen.findByRole('menuitem', { name: 'Re-attach' }));
  expect(pm().reattach).toHaveBeenCalledWith('a');
});
