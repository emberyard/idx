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

// ticket 2030: the Projects heading has add a folder, the Projects page and the list menu (New sandbox is in the menu).
describe('ticket 2030: Projects heading buttons', () => {
  it('has Open a project folder and the Projects page, each named, in order before the menu', () => {
    renderWithIdx(<Sidebar />, { state: state as never });
    const open = within(head()).getByTestId('projects-add');
    expect(open).toHaveAccessibleName(SIDEBAR_NAV.copy.openProjectFolder);
    expect(cls(open)).toContain('lucide-folder-plus');
    const order = [...head().querySelectorAll<HTMLElement>('[data-testid="projects-add"],[data-testid="projects-page"],[data-testid="projects-head-menu"]')].map((e) => e.dataset.testid);
    expect(order).toEqual(['projects-add', 'projects-page', 'projects-head-menu']);
  });

  it('the folder button shows its name on hover', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: state as never });
    await user.hover(within(head()).getByTestId('projects-add'));
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(SIDEBAR_NAV.copy.openProjectFolder), { timeout: 3000 });
  });
});
