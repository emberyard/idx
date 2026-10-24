import { fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { getPreloadMock as pm } from '../test/preloadMock';
import { FilesChangedCard } from './FilesChangedCard';

const project = makeProject({ id: 'p1', path: '/tmp/idx/chat-1' });
const state = { activeProjectId: 'p1', projects: { p1: project } };
const files = [
  { path: '/private/tmp/idx/chat-1/greet.js', add: 4, del: 0 },
  { path: '/private/tmp/idx/chat-1/docs/README.md', add: 1, del: 1 },
];

describe('FilesChangedCard', () => {
  it('shows paths relative to the project, never /private/tmp/…', () => {
    renderWithIdx(<FilesChangedCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state });
    expect(screen.getByText('greet.js')).toBeInTheDocument();
    expect(screen.getByText('docs/README.md')).toBeInTheDocument();
    expect(screen.queryByText(/private/)).toBeNull();
  });
  it('a row opens Diff on that turn, scrolled to that file', async () => {
    const { user, store } = renderWithIdx(<FilesChangedCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state });
    await user.click(screen.getByRole('button', { name: 'Open diff of docs/README.md' }));
    expect(store.getState().diffTarget).toEqual({ sessionId: 's1', messageId: 'a1', path: 'docs/README.md' });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
  });
  it('rows are plain text when the turn has no snapshots', () => {
    renderWithIdx(<FilesChangedCard sessionId="s1" messageId="a1" files={files} diffAvailable={false} />, { state });
    expect(screen.getByText('greet.js')).toBeInTheDocument();
    expect(screen.queryByRole('button')).toBeNull();
  });
  it('ticket 529: right-click on a row gives the same file menu as everywhere else, with Open diff after its rows', async () => {
    const { user, store } = renderWithIdx(<FilesChangedCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state });
    fireEvent.contextMenu(document.querySelector('[data-changed-file="docs/README.md"]')!);
    const menu = await screen.findByRole('menu');
    const labels = within(menu).getAllByRole('menuitem').map((m) => m.textContent ?? '');
    expect(labels.at(-1)).toBe('Open diff'); // the file menu's rows, then this surface's own
    expect(labels.some((l) => l.startsWith('Reveal in Finder'))).toBe(true);
    expect(labels.some((l) => l.startsWith('Copy path'))).toBe(true);
    await user.click(within(menu).getByRole('menuitem', { name: /^Reveal in Finder/ }));
    expect(pm().revealInFinder).toHaveBeenCalledWith('/private/tmp/idx/chat-1/docs/README.md');
    fireEvent.contextMenu(document.querySelector('[data-changed-file="docs/README.md"]')!);
    await user.click(within(await screen.findByRole('menu')).getByRole('menuitem', { name: 'Open diff' }));
    expect(store.getState().diffTarget).toEqual({ sessionId: 's1', messageId: 'a1', path: 'docs/README.md' });
  });
  it('ticket 529: the chip beside "Open diff" says Open file', () => {
    renderWithIdx(<FilesChangedCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state: { ...state, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } } });
    expect(within(document.querySelector('[data-changed-file="greet.js"]') as HTMLElement).getByText('Open file')).toBeInTheDocument();
  });
  it('ticket 529: without snapshots the menu has no Open diff but still the file rows', async () => {
    renderWithIdx(<FilesChangedCard sessionId="s1" messageId="a1" files={files} diffAvailable={false} />, { state });
    fireEvent.contextMenu(document.querySelector('[data-changed-file="greet.js"]')!);
    const labels = within(await screen.findByRole('menu')).getAllByRole('menuitem').map((m) => m.textContent ?? '');
    expect(labels).not.toContain('Open diff');
    expect(labels.some((l) => l.startsWith('Reveal in Finder'))).toBe(true);
  });
});
