import { screen, within, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ACTION_COPY, SIDEBAR_NAV } from '#config';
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

// ticket 1772: the Projects heading's bare + became two named buttons: Open a project folder, New sandbox.
describe('ticket 1772: Projects heading create buttons', () => {
  it('has Open a project folder (folder + plus) and New sandbox (folder + flask), each named, in order before Collapse all and the menu', () => {
    renderWithIdx(<Sidebar />, { state: state as never });
    const open = within(head()).getByTestId('projects-add');
    const sandbox = within(head()).getByTestId('projects-new-sandbox');
    expect(open).toHaveAccessibleName(SIDEBAR_NAV.copy.openProjectFolder);
    expect(sandbox).toHaveAccessibleName(ACTION_COPY.newSandbox);
    expect(cls(open)).toContain('lucide-folder-plus');
    expect(cls(sandbox)).toContain('lucide-folder-flask');
    expect(within(head()).queryByRole('button', { name: ACTION_COPY.addFolderAsProject })).toBeNull();
    const order = [...head().querySelectorAll<HTMLElement>('[data-testid="projects-add"],[data-testid="projects-new-sandbox"],[data-testid="projects-fold-all"],[data-testid="projects-head-menu"]')].map((e) => e.dataset.testid);
    expect(order).toEqual(['projects-add', 'projects-new-sandbox', 'projects-fold-all', 'projects-head-menu']);
  });

  it.each([['projects-add', SIDEBAR_NAV.copy.openProjectFolder], ['projects-new-sandbox', ACTION_COPY.newSandbox]])('%s shows its name on hover', async (id, name) => {
    const { user } = renderWithIdx(<Sidebar />, { state: state as never });
    await user.hover(within(head()).getByTestId(id));
    await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent(name), { timeout: 3000 });
  });
});
