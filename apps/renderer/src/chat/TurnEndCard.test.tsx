import { FILE_OPEN } from '#config';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { getPreloadMock as pm } from '../test/preloadMock';
import { TurnEndCard } from './TurnEndCard';

const project = makeProject({ id: 'p1', path: '/tmp/idx/chat-1' });
const state = { activeProjectId: 'p1', projects: { p1: project } };
const files = [
  { path: '/private/tmp/idx/chat-1/greet.js', add: 4, del: 0 },
  { path: '/private/tmp/idx/chat-1/docs/README.md', add: 1, del: 1 },
];

describe('TurnEndCard', () => {
  it('ticket 926: a big turn lists the first files and one Show N more line', () => {
    const many = Array.from({ length: 20 }, (_, i) => ({ path: `/private/tmp/idx/chat-1/src/f${i}.ts`, add: i, del: 0 }));
    const { container } = renderWithIdx(<TurnEndCard sessionId="s1" messageId="big" files={many} diffAvailable />, { state });
    expect(container.querySelectorAll('[data-changed-dir]').length).toBe(8);
    expect(screen.getByText('20 files changed')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Show 12 more files/ }));
    expect(container.querySelectorAll('[data-changed-dir]').length).toBe(20);
    expect(screen.getByRole('button', { name: /Show fewer/ })).toBeInTheDocument();
  });
  it('shows paths relative to the project, never /private/tmp/…', () => {
    renderWithIdx(<TurnEndCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state });
    expect(screen.getByText('greet.js')).toBeInTheDocument();
    // ticket 632: the file name first, its folder dim beside it; the full path is the tooltip
    expect(screen.getByText('README.md')).toBeInTheDocument();
    expect(screen.getByText('docs')).toHaveAttribute('data-changed-dir');
    expect(screen.getByText('README.md')).toHaveAttribute('title', '/private/tmp/idx/chat-1/docs/README.md');
    expect(screen.queryByText(/private/)).toBeNull();
  });
  it('a row opens Diff on that turn, scrolled to that file', async () => {
    const { user, store } = renderWithIdx(<TurnEndCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state });
    await user.click(screen.getByRole('button', { name: 'Open diff of docs/README.md' }));
    expect(store.getState().diffTarget).toEqual({ sessionId: 's1', messageId: 'a1', path: 'docs/README.md' });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
  });
  it('rows are plain text when the turn has no snapshots', () => {
    renderWithIdx(<TurnEndCard sessionId="s1" messageId="a1" files={files} diffAvailable={false} />, { state });
    expect(screen.getByText('greet.js')).toBeInTheDocument();
    // the rows are plain text (no Open diff button per row); the head keeps Review (and Undo while snapshots are on)
    expect(screen.queryByRole('button', { name: /Open diff of/ })).toBeNull();
  });
  it('ticket 529: right-click on a row gives the same file menu as everywhere else, with Open diff after its rows', async () => {
    const { user, store } = renderWithIdx(<TurnEndCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state });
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
  it('ticket 632: the Open file button is an icon (no text) that keeps its name and tooltip, and is revealed on hover or focus', () => {
    renderWithIdx(<TurnEndCard sessionId="s1" messageId="a1" files={files} diffAvailable />, { state: { ...state, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } } });
    const row = document.querySelector('[data-changed-file="greet.js"]') as HTMLElement;
    const btn = within(row).getByRole('button', { name: FILE_OPEN.copy.chipTitle('greet.js') });
    vi.useFakeTimers();
    fireEvent.pointerEnter(btn.parentElement!);
    act(() => { vi.advanceTimersByTime(600); });
    expect(screen.getByRole('tooltip')).toHaveTextContent(FILE_OPEN.copy.chipTitle('greet.js'));
    vi.useRealTimers();
    expect(btn.textContent).toBe('');
    expect(btn.className).toContain('opacity-0');
    expect(btn.className).toContain('focus-visible:opacity-100');
    expect(within(row).queryByText('Open file')).toBeNull();
  });
  it('ticket 529: without snapshots the menu has no Open diff but still the file rows', async () => {
    renderWithIdx(<TurnEndCard sessionId="s1" messageId="a1" files={files} diffAvailable={false} />, { state });
    fireEvent.contextMenu(document.querySelector('[data-changed-file="greet.js"]')!);
    const labels = within(await screen.findByRole('menu')).getAllByRole('menuitem').map((m) => m.textContent ?? '');
    expect(labels).not.toContain('Open diff');
    expect(labels.some((l) => l.startsWith('Reveal in Finder'))).toBe(true);
  });
  it('ticket 632: files outside the project sit under ONE sub-header, with no badge on each row', () => {
    renderWithIdx(<TurnEndCard sessionId="s1" messageId="a1" diffAvailable files={[{ path: '/Users/someone/Library/Caches/x/work/a.html', add: 1, del: 0 }, { path: '/tmp/idx/chat-1/b.ts', add: 1, del: 0 }, { path: '/Users/someone/Library/Caches/x/work/c.html', add: 1, del: 0 }]} />, { state });
    const headers = document.querySelectorAll('[data-outside]');
    expect(headers).toHaveLength(1);
    expect(headers[0]).toHaveTextContent('Outside the project');
    const rows = [...document.querySelectorAll('[data-changed-file]')].map((r) => r.getAttribute('data-changed-file'));
    expect(rows).toEqual(['b.ts', '/Users/someone/Library/Caches/x/work/a.html', '/Users/someone/Library/Caches/x/work/c.html']); // inside first, then the group
    expect(headers[0]!.compareDocumentPosition(document.querySelector('[data-changed-file$="a.html"]')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getAllByText('a.html')[0]!.nextElementSibling).toHaveTextContent('~/…/work');
  });
});
