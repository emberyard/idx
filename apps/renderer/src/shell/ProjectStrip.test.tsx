import { getPreloadMock as pm } from '../test/preloadMock';
import { fireEvent, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectStrip } from './ProjectStrip';

const state = {
  windowProjectIds: ['p1', 'p2'],
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'idx' }), p2: makeProject({ id: 'p2', name: 'sandbox-7' }) },
  sessions: { s: makeSession({ id: 's', projectId: 'p2', status: 'working' as const }) },
};

it('renders project tabs with active state and a busy glyph', () => {
  renderWithIdx(<ProjectStrip />, { state });
  expect(screen.getByRole('tablist', { name: 'Projects' })).toBeInTheDocument();
  expect(screen.getByRole('tab', { name: /idx/ })).toHaveAttribute('aria-selected', 'true');
  expect(screen.getByRole('img', { name: 'Working' })).toBeInTheDocument();
});
it('switches project on click', async () => {
  const { user, client } = renderWithIdx(<ProjectStrip />, { state });
  await user.click(screen.getByRole('tab', { name: /sandbox-7/ }));
  expect(client.calls.some((c) => c.method === 'project.open')).toBe(true);
});
it('dragging a tab hands the drag to main (start → end; main decides tear-off)', () => {
  renderWithIdx(<ProjectStrip />, { state });
  const tab = screen.getByRole('tab', { name: /sandbox-7/ });
  const dt = { setData() {}, getData: () => 'p2', types: ['application/x-idx-project'], effectAllowed: '', dropEffect: 'none' };
  fireEvent.dragStart(tab, { dataTransfer: dt });
  expect(pm().drag.start).toHaveBeenCalledWith('p2');
  fireEvent.dragEnd(tab, { dataTransfer: dt, screenX: -500, screenY: -500 });
  expect(pm().drag.end).toHaveBeenCalled();
});
it('drop on the strip reports the insertion index to main', () => {
  renderWithIdx(<ProjectStrip />, { state });
  const strip = screen.getByRole('tablist', { name: 'Projects' });
  const dt = { getData: () => 'p9', types: ['application/x-idx-project'], dropEffect: '' };
  fireEvent.dragOver(strip, { dataTransfer: dt, clientX: 5 });
  fireEvent.drop(strip, { dataTransfer: dt, clientX: 5 });
  // jsdom tabs have zero width, so the pointer lands after the last tab.
  expect(pm().drag.drop).toHaveBeenCalledWith(2);
});
