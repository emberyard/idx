import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useShortcuts } from '../keys/shortcuts';
import { getPreloadMock as pm } from '../test/preloadMock';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { CommandPalette } from './CommandPalette';

const state = {
  paletteOpen: true,
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', name: 'idx', lastOpenedAt: 2 }), p2: makeProject({ id: 'p2', name: 'blog', lastOpenedAt: 1 }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p2', title: 'Write launch post', status: 'working' }) },
};

it('opens with grouped results, filters, runs on Enter and closes', async () => {
  const { user, client, store } = renderWithIdx(<CommandPalette />, { state });
  expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument();
  const input = screen.getByRole('textbox', { name: 'Search projects, chats and commands' });
  // The search field keeps the control-xs floor and can grow with text zoom. The type stays text-base.
  expect(input).toHaveClass('min-h-control-xs');
  expect(input).not.toHaveClass('h-control-xs');
  expect(screen.getByRole('group', { name: 'Projects' })).toBeInTheDocument();
  // an empty box starts with recent chats (each naming its project), then projects, then the top commands.
  const recent = screen.getByRole('group', { name: 'Recent chats' });
  expect(within(recent).getByRole('img', { name: 'Working' })).toBeInTheDocument();
  const [newest, door] = within(recent).getAllByRole('option');
  expect(newest).toHaveTextContent('Write launch post');
  expect(door).toHaveTextContent('All chats');
  // the fixture's projects are chats with no project (no folder of yours), so the column says so
  expect(newest!.querySelector('[data-palette-project]')).toHaveTextContent('No project');
  expect(screen.getAllByRole('option')[0]).toHaveTextContent('Write launch post');
  expect(screen.getAllByRole('group').map((g) => g.getAttribute('aria-label'))).toEqual(['Recent chats', 'Projects', 'Commands']);
  await user.type(input, 'launch post');
  expect(screen.getAllByRole('option')).toHaveLength(2); // the chat, then All results
  await user.keyboard('{Enter}');
  expect(store.getState().activeSessionByProject.p2).toBe('s1');
  expect(client.calls.some((c) => c.method === 'project.open')).toBe(true);
  expect(store.getState().paletteOpen).toBe(false);
});
it('offers New chat (⌘N): the Home composer, nothing created until the first prompt', async () => {
  const { user, client, store } = renderWithIdx(<CommandPalette />, { state: { ...state, windowProjectIds: ['p1'] } });
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'new chat');
  const option = screen.getAllByRole('option')[0]!;
  expect(option).toHaveTextContent('New chat');
  expect(option).toHaveTextContent('⌘N');
  await user.keyboard('{Enter}');
  expect(client.calls.some((c) => c.method === 'session.quickStart')).toBe(false);
  expect(store.getState().activeProjectId).toBeNull();
});
it('shows an empty state', async () => {
  const { user } = renderWithIdx(<CommandPalette />, { state });
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'qqqqqq');
  // ticket 935: it says what was searched and where; Enter on nothing flashes that note instead of doing nothing.
  expect(screen.getByTestId('palette-empty')).toHaveTextContent('No results match \u201cqqqqqq\u201d.'); // ACTION_COPY.noMatch
  expect(screen.getByTestId('palette-empty')).toHaveTextContent('Searched projects, chats, commands, settings and messages.');
  await user.keyboard('{Enter}');
  expect(screen.getByTestId('palette-empty')).toHaveAttribute('data-nudge', 'true');
  await user.keyboard('{Escape}');
  expect(screen.queryByRole('dialog')).toBeNull();
});

const search = async (user: ReturnType<typeof renderWithIdx>['user'], q: string) => {
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), q);
  return screen.getAllByRole('option')[0]!;
};

it('Toggle sidebar / Toggle right panel run the same actions as ⌘B / ⌘J and show those keys', async () => {
  const { user, store } = renderWithIdx(<CommandPalette />, { state });
  const opt = await search(user, 'toggle sidebar');
  expect(opt).toHaveTextContent('⌘B');
  await user.keyboard('{Enter}');
  expect(store.getState().sidebarOpen).toBe(false);
  act(() => store.setState({ paletteOpen: true }));
  const panel = await search(user, 'toggle right panel');
  expect(panel).toHaveTextContent('⌘J');
});
it('Stop shows only while the active session runs a turn, with ⌘. as its hint', async () => {
  const working = { ...state, activeSessionByProject: { p1: 's9' }, sessions: { s9: makeSession({ id: 's9', projectId: 'p1', status: 'working' }) } };
  const { user, client } = renderWithIdx(<CommandPalette />, { state: working });
  const opt = await search(user, 'stop the running');
  expect(opt).toHaveTextContent('⌘.');
  await user.keyboard('{Enter}');
  // IDX-1183: Stop stops at once, like every other Stop.
  expect(client.calls.some((c) => c.method === 'session.takeQueued')).toBe(true);
});
it('Attach latest screenshot runs the composer’s ⌘⇧V handler', async () => {
  const handler = vi.fn();
  function Composerish() { useShortcuts({ 'composer.pasteScreenshot': handler }); return null; }
  const { user } = renderWithIdx(<><Composerish /><CommandPalette /></>, { state });
  const opt = await search(user, 'latest screenshot');
  expect(opt).toHaveTextContent('⌘⇧V');
  await user.keyboard('{Enter}');
  expect(handler).toHaveBeenCalledOnce();
});
it('Reveal in Finder, Move to a project (the project menu row) and New window', async () => {
  const sandbox = { ...state, projects: { ...state.projects, p1: makeProject({ id: 'p1', name: 'idx', kind: 'sandbox', path: '/tmp/sb' }) } };
  const { user, store } = renderWithIdx(<CommandPalette />, { state: sandbox });
  await search(user, 'reveal this scratch folder');
  await user.keyboard('{Enter}');
  expect(pm().revealInFinder).toHaveBeenCalledWith('/tmp/sb');
  act(() => store.setState({ paletteOpen: true }));
  await search(user, 'move to a project'); // ticket 639: the project menu's own words
  await user.keyboard('{Enter}');
  // ticket 108: straight to the folder dialog (it starts in ~/code).
  expect(pm().pickFolder).toHaveBeenCalledWith(expect.objectContaining({ purpose: 'keep' }));
  act(() => store.setState({ paletteOpen: true }));
  const win = await search(user, 'new window');
  expect(win).toHaveTextContent('⌘⇧N');
  await user.keyboard('{Enter}');
  expect(pm().newWindow).toHaveBeenCalledOnce();
});
it('Keep / Discard are not offered for a regular project; New scratch folder always is', async () => {
  const { user } = renderWithIdx(<CommandPalette />, { state: { ...state, projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } } });
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'scratch folder');
  expect(screen.queryByText(/Move to a project/)).toBeNull();
  expect(screen.queryByText(/Discard scratch/)).toBeNull();
  expect(screen.getByRole('option', { name: /New scratch folder/ })).toBeInTheDocument(); // the typed word is a <mark> inside the label (ticket 1183)
});

it('searches message text across sessions after a pause and opens the matching session (audit Later)', async () => {
  const { user, client, store } = renderWithIdx(<CommandPalette />, {
    state,
    client: (await import('../test/fakeHost')).createFakeHost({
      'session.search': ({ query }: { query: string }) => (query === 'backoff' ? [{ sessionId: 's1', projectId: 'p2', messageId: 'm9', role: 'assistant', ts: 5, snippet: '…use exponential backoff here…', matchStart: 17, matchLength: 7, matches: [[17, 7]], cli: 'claude' }] : []),
    }),
  });
  const input = screen.getByRole('textbox', { name: 'Search projects, chats and commands' });
  await user.type(input, 'b');
  expect(client.calls.some((c) => c.method === 'session.search')).toBe(false);
  await user.type(input, 'ackoff');
  // a hit in a chat is a row of the one Chats group: the chat's title, its project, then the matched line under it.
  const group = await screen.findByRole('group', { name: 'Chats' });
  const row = await within(group).findByRole('option', { name: /Write launch post/ });
  expect(row.querySelector('[data-option-title]')).toHaveTextContent('Write launch post');
  expect(row.querySelector('[data-option-second]')).toHaveTextContent('…use exponential backoff here…');
  expect(row.querySelector('[data-option-second] mark')).toHaveTextContent('backoff');
  expect(row.querySelector('[data-palette-project]')).toHaveTextContent('No project');
  expect(screen.queryByRole('group', { name: 'Messages' })).toBeNull();
  expect(screen.queryByTestId('palette-searching')).toBeNull();
  expect(client.calls.filter((c) => c.method === 'session.search')).toHaveLength(1);
  await user.click(row);
  expect(store.getState().activeSessionByProject.p2).toBe('s1');
  expect(store.getState().paletteOpen).toBe(false);
});

it('says it is searching message text only when the host is slow, then lists the line', async () => {
  const hit = { sessionId: 's1', projectId: 'p2', messageId: 'm9', role: 'assistant' as const, ts: 5, snippet: '…use exponential backoff here…', matchStart: 17, matchLength: 7, matches: [[17, 7]] as [number, number][], cli: 'claude' as const };
  let release: (hits: typeof hit[]) => void = () => {};
  const pending = new Promise<typeof hit[]>((r) => { release = r; });
  const { user } = renderWithIdx(<CommandPalette />, {
    state,
    client: (await import('../test/fakeHost')).createFakeHost({
      'session.search': () => pending,
    }),
  });
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'backoff');
  expect(screen.queryByTestId('palette-searching')).toBeNull();
  expect(await screen.findByTestId('palette-searching', {}, { timeout: 2000 })).toHaveTextContent('Searching messages');
  await act(async () => { release([hit]); });
  expect((await screen.findByRole('option', { name: /Write launch post/ })).querySelector('[data-option-second]')).toHaveTextContent('…use exponential backoff here…');
  expect(screen.queryByTestId('palette-searching')).toBeNull();
});

it('lists a quick chat once: as its session, not also under Projects (ticket 58)', () => {
  const chats = {
    ...state,
    projects: { ...state.projects, c1: makeProject({ id: 'c1', name: 'Fix the build', kind: 'sandbox', path: '/tmp/c1' }), c2: makeProject({ id: 'c2', name: 'Empty chat', kind: 'sandbox', path: '/tmp/c2' }) },
    sessions: { ...state.sessions, s9: makeSession({ id: 's9', projectId: 'c1', title: 'Fix the build' }) },
  };
  renderWithIdx(<CommandPalette />, { state: chats });
  expect(screen.getAllByRole('option').filter((o) => o.textContent?.includes('Fix the build'))).toHaveLength(1);
  const projectsGroup = screen.getByRole('group', { name: 'Projects' });
  expect(projectsGroup).not.toHaveTextContent('Fix the build');
  // a chat with no session yet is still reachable
  expect(projectsGroup).toHaveTextContent('Empty chat');
});

it('ticket 76: 500 projects and 300 "hi" chats stay bounded per group, still offer commands, tell the chats apart, and search finds a first prompt', async () => {
  const now = Date.now();
  const projects = Object.fromEntries(Array.from({ length: 500 }, (_, i) => [`p${i}`, makeProject({ id: `p${i}`, name: `proj-${i}`, lastOpenedAt: i })]));
  const sessions = Object.fromEntries(Array.from({ length: 300 }, (_, i) => [`s${i}`, makeSession({
    id: `s${i}`, projectId: `p${i}`, title: 'hi', lastEventAt: now - i * 60_000, ...(i === 7 ? { preview: 'hi, refactor the billing page' } : {}),
  })]));
  const { user, store } = renderWithIdx(<CommandPalette />, { state: { paletteOpen: true, activeProjectId: null, projects, sessions } });
  const options = screen.getAllByRole('option');
  expect(options.length).toBeLessThan(120);
  expect(screen.getByRole('group', { name: 'Commands' })).toBeInTheDocument();
  expect(screen.queryByTestId('palette-more')).toBeNull(); // IDX-1178 P5: the footer counts results once, with no "type to search" line
  // the count says what it counts, and the list has a height cap that does not need the whole screen.
  expect(screen.getByTestId('palette-count')).toHaveTextContent(/^6 chats · 4 projects · 6 commands$/);
  expect(screen.getByTestId('palette-list').getAttribute('style')).toContain('min(50vh');
  expect(screen.getByTestId('palette-list').nextElementSibling?.className).toMatch(/flex-nowrap/);
  expect(screen.getByTestId('palette-list').nextElementSibling?.className).not.toMatch(/overflow-hidden/);
  // one Recent chats group, capped, ending in Show N more (it opens the Chats filter).
  const chats = screen.getByRole('group', { name: 'Recent chats' });
  const chatRows = within(chats).getAllByRole('option');
  expect(chatRows).toHaveLength(8);
  expect(chatRows[6]).toHaveTextContent('Show 294 more');
  expect(chatRows[7]).toHaveTextContent('All chats');
  // same-titled chats carry a time: each row's age, in the sidebar's form (no second, absolute time beside it)
  expect([...chats.querySelectorAll('[data-option-meta]')].length).toBe(6);
  expect(chats).not.toHaveTextContent('Today');
  await user.click(chatRows[6]!);
  expect(screen.getByTestId('palette-kind-chats')).toHaveAttribute('aria-checked', 'true');
  expect(screen.getByRole('textbox', { name: 'Search projects, chats and commands' })).toHaveFocus();
  expect(screen.queryByRole('group', { name: 'Commands' })).toBeNull();
  await user.click(screen.getByTestId('palette-kind-all'));
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'billing');
  const hit = screen.getAllByRole('option')[0]!;
  // the words were in the first message, not the title: that line shows under the title, the word marked.
  expect(hit.querySelector('[data-option-second]')).toHaveTextContent('hi, refactor the billing page');
  expect(hit.querySelector('[data-option-second] mark')).toHaveTextContent('billing');
  await user.keyboard('{Enter}');
  expect(store.getState().activeSessionByProject.p7).toBe('s7');
});

describe('ticket 76 palette', () => {
  it('offers All projects… and ⌘↵ opens a project result in a new window', async () => {
    const { user } = renderWithIdx(<CommandPalette />, { state: { paletteOpen: true, projects: { p9: makeProject({ id: 'p9', name: 'zeta-infra', kind: 'repo', path: '/code/zeta' }) } } });
    await user.keyboard('zeta-infra');
    await user.keyboard('{Meta>}{Enter}{/Meta}');
    expect(pm().openPlace).toHaveBeenCalledWith('p9', { newWindow: true });
  });
});

it('ticket 182 quick switcher (⌘P): projects and chats only, pinned first, open ones say where', async () => {
  const st = {
    ...state, paletteScope: 'switch' as const, windowId: 'w1',
    openByWindow: { w1: ['p1'], w2: ['p3'] },
    projects: { ...state.projects, p3: makeProject({ id: 'p3', name: 'notes', lastOpenedAt: 0, pinned: true }) },
  };
  renderWithIdx(<CommandPalette />, { state: st });
  expect(screen.getByRole('textbox', { name: 'Switch to a project or chat' })).toBeInTheDocument();
  expect(screen.queryByRole('group', { name: 'Commands' })).toBeNull();
  const opts = screen.getAllByRole('option');
  expect(opts[0]).toHaveTextContent('notes');
  expect(opts[0]).toHaveTextContent('Another window');
  // ticket 935: "This window" on every row open here said nothing; only another window is named.
  expect(screen.getByRole('option', { name: /idx/ })).not.toHaveTextContent('This window');
});

it('ticket 415 Go to project…: projects only, most recently used first; Enter opens it as a tab in this window', async () => {
  const { user, store } = renderWithIdx(<CommandPalette />, { state: { ...state, projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', quick: false, lastOpenedAt: 2 }), p2: makeProject({ id: 'p2', name: 'blog', kind: 'repo', quick: false, lastOpenedAt: 1 }) }, paletteScope: 'projects' as const, windowProjectIds: ['p1'] } });
  expect(screen.getByRole('textbox', { name: 'Go to a project (recent first)' })).toBeInTheDocument();
  expect(screen.queryByRole('option', { name: /Write launch post/ })).toBeNull();
  expect(screen.queryByRole('option', { name: /New chat/ })).toBeNull();
  expect(screen.getAllByRole('option').map((o) => o.textContent)[0]).toMatch(/blog/); // the project in front is not offered first
  await user.keyboard('{Enter}');
  expect(store.getState().windowProjectIds).toContain('p2');
  expect(store.getState().activeProjectId).toBe('p2');
});
it('ticket 415: the ⌘K command list has Go to project…', async () => {
  const { user } = renderWithIdx(<CommandPalette />, { state });
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'go to project');
  expect(screen.getAllByRole('option')[0]).toHaveTextContent('Go to project…');
});

it('IDX-631: a project row shows no folder path unless two projects share its name (then the short "…/parent/name"); a query still finds the path', async () => {
  const projects = {
    a: makeProject({ id: 'a', name: 'site', kind: 'repo', path: '/Users/me/work/acme/site' }),
    b: makeProject({ id: 'b', name: 'site', kind: 'repo', path: '/Users/me/home/blog/site' }),
    c: makeProject({ id: 'c', name: 'zeta', kind: 'repo', path: '/Users/me/code/deep/zeta' }),
  };
  const { user } = renderWithIdx(<CommandPalette />, { state: { paletteOpen: true, projects } });
  const group = screen.getByRole('group', { name: 'Projects' });
  expect(group).toHaveTextContent('…/acme/site');
  expect(group).toHaveTextContent('…/blog/site');
  expect(group).not.toHaveTextContent('/Users/me');
  expect(group).not.toHaveTextContent('deep');
  await user.keyboard('code/deep');
  expect(screen.getAllByRole('option')[0]).toHaveTextContent('zeta');
});

// IDX-1183 UX-26: ⌘P is the switcher: titled for what it does, the project in front and its chats first, then by last use (it listed another project's newer chat first).
it('UX-26: the switcher is titled "Switch project or chat" and lists the front project\'s chats before a newer chat of another project', () => {
  renderWithIdx(<CommandPalette />, { state: {
    ...state, paletteScope: 'switch' as const,
    sessions: {
      s1: makeSession({ id: 's1', projectId: 'p2', title: 'Newest in blog', lastEventAt: 9000, lastActivityAt: 9000 }),
      s2: makeSession({ id: 's2', projectId: 'p1', title: 'Older in idx', lastEventAt: 100, lastActivityAt: 100 }),
    },
  } });
  expect(screen.getByRole('dialog', { name: 'Switch project or chat' })).toBeInTheDocument();
  const chats = within(screen.getByRole('listbox')).getAllByRole('option').map((o) => o.textContent ?? '').filter((t) => /Newest in blog|Older in idx/.test(t));
  expect(chats[0]).toContain('Older in idx');
  expect(chats[1]).toContain('Newest in blog');
});
it('UX-26: ⌘K is titled "Search" (ticket 1945: one word per idea)', () => {
  renderWithIdx(<CommandPalette />, { state });
  expect(screen.getByRole('dialog', { name: 'Search' })).toBeInTheDocument();
});

it('a filter lasts while the palette is open; closed any way, it opens next time on All', async () => {
  const { user, store } = renderWithIdx(<CommandPalette />, { state });
  const box = screen.getByRole('textbox', { name: 'Search projects, chats and commands' });
  await user.keyboard('{Tab}');
  expect(screen.getByTestId('palette-kind-chats')).toHaveAttribute('aria-checked', 'true');
  expect(box).toHaveFocus();
  await user.keyboard('{Shift>}{Tab}{/Shift}');
  expect(screen.queryByTestId('palette-kinds')).toBeNull(); // back on All with an empty box: no filters drawn
  await user.keyboard('{Tab}');
  await user.click(screen.getByTestId('palette-kind-projects'));
  expect(screen.queryByRole('group', { name: 'Commands' })).toBeNull();
  expect(screen.getByRole('group', { name: 'Projects' })).toBeInTheDocument();
  await user.type(box, 'blog');
  act(() => store.setState({ paletteOpen: false }));
  act(() => store.setState({ paletteOpen: true }));
  expect(screen.getByRole('textbox', { name: 'Search projects, chats and commands' })).toHaveValue('');
  // back on All: the short start with every kind, no filters drawn; the first Tab goes on from All to Chats.
  expect(screen.getByRole('group', { name: 'Commands' })).toBeInTheDocument();
  await user.keyboard('{Tab}');
  expect(screen.getByTestId('palette-kind-chats')).toHaveAttribute('aria-checked', 'true');
});

it('ticket 1758: Copy chat reference is a command for the chat in front and copies its idx://chat link with the title', async () => {
  const front = { ...state, activeSessionByProject: { p1: 's9' }, sessions: { s9: makeSession({ id: 's9', projectId: 'p1', title: 'Plan the launch' }) } };
  const { user } = renderWithIdx(<CommandPalette />, { state: front });
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'Copy chat reference');
  expect(screen.getAllByRole('option')[0]).toHaveTextContent('Copy chat reference');
  await user.keyboard('{Enter}');
  expect(await navigator.clipboard.readText()).toBe('[Plan the launch](idx://chat/s9)');
});

// ticket 1770: a calm ⌘K.
it('is a fixed comfortable width from the token, with the project as a suffix in the title row', async () => {
  renderWithIdx(<CommandPalette />, { state });
  const dialog = screen.getByRole('dialog', { name: 'Search' });
  expect(dialog.className).toContain('max-w-palette');
  const tokens = await import('@idx/tokens');
  expect(tokens.size.palette).toBe('min(680px, calc(100vw - 48px))');
  const row = within(screen.getByRole('group', { name: 'Recent chats' })).getAllByRole('option')[0]!;
  const title = row.querySelector('[data-option-title]')!;
  const project = row.querySelector('[data-palette-project]')!;
  expect(title.className).not.toContain('flex-1'); // the title does not push the project to a far column
  // the project sits right after the title in the same row, not in a far column; the age is the last cell.
  expect(title.nextElementSibling).toContainElement(project as HTMLElement);
  expect(row.querySelector('[data-palette-agent]')!.compareDocumentPosition(title) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(row.lastElementChild).toBe(row.querySelector('[data-option-meta]'));
});
it('ticket 1941: no Needs you group; a typed search ends with All results, which opens All chats on the same words', async () => {
  const { user, store } = renderWithIdx(<CommandPalette />, { state });
  expect(screen.queryByRole('group', { name: 'Needs you' })).toBeNull();
  expect(screen.queryByRole('option', { name: 'All results' })).toBeNull();
  expect(screen.getByTestId('palette-count')).toHaveClass('sr-only');
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), Object.values(state.sessions!)[0]!.title);
  const all = screen.getByRole('option', { name: 'All results' });
  expect(screen.getAllByRole('option').at(-1)).toBe(all);
  await user.click(all);
  expect(store.getState()).toMatchObject({ view: 'chats', chatsStartQuery: Object.values(state.sessions!)[0]!.title, paletteOpen: false });
});

it('ticket 1941: words said only in an archived chat get All results too, since All chats lists it', async () => {
  const gone = { ...Object.values(state.sessions!)[0]!, id: 'gone1', title: 'Old notes', archived: true };
  const { createFakeHost } = await import('../test/fakeHost');
  const { user } = renderWithIdx(<CommandPalette />, {
    state,
    client: createFakeHost({
      'session.search': () => [{ sessionId: 'gone1', projectId: gone.projectId, messageId: 'm1', role: 'user', ts: 5, snippet: 'zyzzyva', matchStart: 0, matchLength: 7, matches: [[0, 7]], cli: 'claude' }],
      'session.list': () => [gone],
      'project.list': () => Object.values(state.projects!),
    } as never),
  });
  await user.type(screen.getByRole('textbox', { name: 'Search projects, chats and commands' }), 'zyzzyva');
  await screen.findByRole('option', { name: /Old notes/ });
  expect(screen.getByRole('option', { name: 'All results' })).toBeInTheDocument();
});
