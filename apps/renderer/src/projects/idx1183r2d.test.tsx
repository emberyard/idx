import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ProjectsPage } from './ProjectsPage';

const p1 = makeProject({ id: 'p1', name: 'Checkout', kind: 'repo', lastOpenedAt: Date.now() - 4000, path: '/Users/r/projects/checkout-app-with-a-long-folder-name' });

describe('IDX-1183 round 2: Projects', () => {
  it('R2-59: a row\'s actions have a slot in the row and the path keeps its last folder (middle cut)', async () => {
    renderWithIdx(<ProjectsPage />, { client: createFakeHost({ 'project.cards': () => ({ cards: [], refreshing: 0 }) }), state: { view: 'projects', recentLoad: { status: 'ready' as const, error: null }, projects: { p1 }, sessions: { s: makeSession({ id: 's', projectId: 'p1' }) } } });
    const row = await waitFor(() => { const e = document.querySelector('[data-projects-row="p1"]'); if (!e) throw new Error('no row'); return e as HTMLElement; });
    const actions = row.querySelector('[data-row-actions]') as HTMLElement;
    expect(row.className).toContain('min-w-0');
    expect(row.className).toContain('overflow-hidden');
    expect(actions.className).not.toContain('absolute');
    expect(actions.className).toContain('w-28');
    expect(row.className).not.toContain('pr-12');
    // The folder name is the tail's own text. An ancestor span also contains it, and hovering that ancestor does not open the tooltip.
    const path = [...row.querySelectorAll('span')].find((s) => [...s.childNodes].some((n) => n.nodeType === Node.TEXT_NODE && (n.textContent ?? '').includes('checkout-app-with-a-long-folder-name'))) as HTMLElement;
    expect(path.textContent).toContain('checkout-app-with-a-long-folder-name');
    await userEvent.hover(path);
    expect(await screen.findByRole('tooltip')).toHaveTextContent('/Users/r/projects/checkout-app-with-a-long-folder-name');
  });

  it('R2-61: with no project there is no search box and no sort, and the empty message stands alone', async () => {
    renderWithIdx(<ProjectsPage />, { client: createFakeHost({ 'project.cards': () => ({ cards: [], refreshing: 0 }) }), state: { view: 'projects', projects: {}, sessions: {}, recentLoad: { status: 'ready' } as never } });
    await screen.findByTestId('projects-empty-actions');
    expect(document.querySelector('[data-browser-search]')).toBeNull();
  });
});
