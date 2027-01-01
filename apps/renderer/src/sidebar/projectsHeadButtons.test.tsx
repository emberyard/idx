import { screen, within, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SIDEBAR_NAV } from '#config';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from './Sidebar';

const state = {
  recentLoad: { status: 'ready' as const, error: null },
  projects: { a: makeProject({ id: 'a', name: 'Alpha', kind: 'repo', path: '/a' }), b: makeProject({ id: 'b', name: 'Beta', kind: 'repo', path: '/b' }) },
  sessions: {}, activeProjectId: null, windowProjectIds: ['a', 'b'], attention: [],
};
const head = () => screen.getByTestId('projects-head');
const cls = (el: HTMLElement) => el.querySelector('svg')?.getAttribute('class') ?? '';

// The Projects heading has add a folder, New scratch folder, the Projects page, Collapse / Expand all and the list menu.
describe('ticket 2030: Projects heading buttons', () => {
  it('has Open a project folder and the Projects page, each named, in order before the menu', () => {
    renderWithIdx(<Sidebar />, { state: state as never });
    const open = within(head()).getByTestId('projects-add');
    expect(open).toHaveAccessibleName(SIDEBAR_NAV.copy.openProjectFolder);
    expect(cls(open)).toContain('lucide-folder-plus');
    const order = [...head().querySelectorAll<HTMLElement>('[data-row-end-actions] [data-testid]')].map((e) => e.dataset.testid);
    expect(order).toEqual(['projects-add', 'projects-new-sandbox', 'projects-page', 'projects-fold-all', 'projects-head-menu']);
  });

  it('the folder button shows its name on hover', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: state as never });
    await user.hover(within(head()).getByTestId('projects-add'));
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(SIDEBAR_NAV.copy.openProjectFolder), { timeout: 3000 });
  });
});
