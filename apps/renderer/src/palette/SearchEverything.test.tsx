import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SessionSearchHit } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Marked } from '../ui/Listbox';
import { CommandPalette } from './CommandPalette';

/** IDX-700: ⌘K over the chat-text index: highlighted snippet, CLI mark, chat, project and date; prefixes; the "still building" line. */

const state = {
  paletteOpen: true,
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'idx', lastOpenedAt: 2 }), p2: makeProject({ id: 'p2', name: 'blog', lastOpenedAt: 1 }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p2', kind: 'grok', title: 'Launch post' }) },
};
const hit = (over: Partial<SessionSearchHit> = {}): SessionSearchHit => ({
  sessionId: 's1', projectId: 'p2', messageId: 'm9', role: 'assistant', ts: Date.now() - 3 * 3_600_000,
  snippet: 'rotate the signing certificate before release', matchStart: 19, matchLength: 11, matches: [[19, 11]], cli: 'grok', ...over,
});

describe('Marked', () => {
  it('wraps the given ranges in <mark> and ignores ones outside the text', () => {
    const { container } = renderWithIdx(<Marked text="abc def abc" marks={[[0, 3], [8, 3], [40, 2]]} />);
    expect([...container.querySelectorAll('mark')].map((m) => m.textContent)).toEqual(['abc', 'abc']);
    expect(container.textContent).toBe('abc def abc');
  });
});

describe('⌘K message search', () => {
  it('shows the match highlighted with the CLI, chat, project and age', async () => {
    const client = createFakeHost({ 'session.search': () => [hit()] });
    const { user } = renderWithIdx(<CommandPalette />, { state, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'certificate');
    const row = await screen.findByRole('option', { name: /signing certificate/ });
    expect(row.querySelector('mark')?.textContent).toBe('certificate');
    // ticket 935: the CLI is the chat's own mark (as in the sidebar), not a word badge on every row; the age is in the sidebar's form.
    expect(within(row).getByRole('img', { name: /Grok/ })).toBeInTheDocument();
    expect(row).toHaveTextContent('Launch post');
    expect(row.querySelector('[data-option-meta]')).toHaveTextContent(/^3h$/);
  });

  it('ticket 1327 / IDX-1538: a chat already listed carries its matching line under its title (and a count past one), and is listed once', async () => {
    const client = createFakeHost({ 'session.search': () => [hit({ snippet: 'launch post draft', matchStart: 0, matchLength: 6, matches: [[0, 6]] }), hit({ messageId: 'm10', snippet: 'the launch went well', matchStart: 4, matchLength: 6, matches: [[4, 6]] })] });
    const { user } = renderWithIdx(<CommandPalette />, { state, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'launch');
    const chats = await screen.findByRole('group', { name: 'Chats' });
    await waitFor(() => expect(within(chats).getByRole('option', { name: /Launch post/ }).querySelector('[data-option-second]')).toHaveTextContent('launch post draft'));
    const row = within(chats).getByRole('option', { name: /Launch post/ });
    expect(row).toHaveTextContent('2 matches');
    expect(row.querySelector('[data-option-second] mark')).toHaveTextContent('launch');
    expect(within(chats).getAllByRole('option')).toHaveLength(1);
    expect(screen.queryByRole('group', { name: 'Messages' })).toBeNull();
  });
  it('IDX-1538: a chat listed only for its title shows no second line; the preview never repeats the title', async () => {
    const client = createFakeHost({ 'session.search': () => [] });
    const st = { ...state, sessions: { s1: makeSession({ id: 's1', projectId: 'p2', title: 'Mayank photo studio project', preview: 'Mayank photo studio project, set up the shoot list' }) } };
    const { user } = renderWithIdx(<CommandPalette />, { state: st, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'mayank');
    const row = await screen.findByRole('option', { name: /Mayank photo studio/ });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.search')).toBe(true));
    expect(row.querySelector('[data-option-second]')).toBeNull();
    expect((row.textContent ?? '').split('Mayank photo studio project').length - 1).toBe(1);
  });

  it('sends the whole query to the host, prefixes included, and still ranks projects and chats on the words alone', async () => {
    const client = createFakeHost({ 'session.search': () => [hit()] });
    const { user } = renderWithIdx(<CommandPalette />, { state, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'launch cli:grok');
    await waitFor(() => expect(client.calls.find((c) => c.method === 'session.search')?.params).toEqual({ query: 'launch cli:grok' }));
    // the chat "Launch post" still matches "launch" although the box also holds cli:grok
    expect(await within(await screen.findByRole('group', { name: 'Chats' })).findByRole('option', { name: /Launch post/ })).toBeInTheDocument();
  });

  it('ticket 716: a hit in a chat started elsewhere is tagged with its CLI and opens Started elsewhere on that chat', async () => {
    const client = createFakeHost({ 'session.search': () => [hit({ sessionId: 'outside|p2|cursor|c-1', messageId: 'outside|p2|cursor|c-1|0', cli: 'cursor', outside: { cli: 'cursor', nativeId: 'c-1', title: 'Migration order' } })] });
    const { user, store } = renderWithIdx(<CommandPalette />, { state, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'certificate');
    const row = await screen.findByRole('option', { name: /signing certificate/ });
    expect(row).toHaveTextContent('Cursor · started elsewhere');
    expect(row).toHaveTextContent('Migration order');
    await user.click(row);
    expect(store.getState().importFor).toBe('p2');
    expect(store.getState().importFocus).toEqual({ cli: 'cursor', nativeId: 'c-1' });
  });

  it('says when the index is still being built', async () => {
    const client = createFakeHost({ 'session.search': () => [], 'search.status': () => ({ enabled: true, state: 'building', indexed: 400, total: 1000 }) });
    const { user } = renderWithIdx(<CommandPalette />, { state, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'certificate');
    expect(await screen.findByTestId('palette-index-note')).toHaveTextContent('still being built (40%)');
  });

  it('no note once the index is ready', async () => {
    const client = createFakeHost({ 'session.search': () => [] });
    const { user } = renderWithIdx(<CommandPalette />, { state, client });
    await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'certificate');
    await waitFor(() => expect(client.calls.some((c) => c.method === 'search.status')).toBe(true));
    expect(screen.queryByTestId('palette-index-note')).toBeNull();
  });
});
