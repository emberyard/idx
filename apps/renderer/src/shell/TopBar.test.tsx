import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, within, waitFor } from '@testing-library/react';
import { expect, it } from 'vitest';
import { CHAT_ACTIONS, TOP_BAR } from '#config';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { SessionHeader } from '../chat/SessionHeader';
import { AppShell } from './AppShell';
import { TopBar } from './TopBar';

const s1 = makeSession({ id: 's1', projectId: 'p1', title: 'Add farewell', providerSessionId: 'prov-1' });
const base = {
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, windowProjectIds: ['p1'],
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1 },
  messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('hi')] })] },
};
const ui = (
  <AppShell topBar={<TopBar />} sidebar={<nav>side</nav>} panel={null} main={<SessionHeader />} />
);

it('IDX-1191: one project keeps its name in the bar, beside the chat title, with no tab strip', () => {
  mockMatchMedia(() => true);
  renderWithIdx(ui, { state: base });
  const bar = screen.getByRole('banner');
  expect(screen.getByTestId('topbar-project')).toHaveTextContent('site');
  expect(within(bar).getByRole('button', { name: 'Rename chat: Add farewell' })).toBeInTheDocument();
  expect(screen.queryAllByRole('tablist')).toHaveLength(0);
  expect(screen.queryByRole('button', { name: 'Open a project' })).toBeNull();
});

it('IDX-1160: a single chat draws its header INTO the bar: one banner, the title in it, and no second row', () => {
  mockMatchMedia(() => true);
  renderWithIdx(ui, { state: base });
  const bar = screen.getByRole('banner');
  expect(screen.getAllByRole('banner')).toHaveLength(1);
  expect(within(bar).getByRole('button', { name: 'Rename chat: Add farewell' })).toBeInTheDocument();
  expect(within(bar).getByRole('button', { name: 'More chat actions' })).toBeInTheDocument();
  // The bar's own menu steps aside: one more menu.
  expect(screen.queryByTestId('topbar-more')).toBeNull();
});

it('IDX-1183 (R2A2, overrules IDX-1160): the chat\'s one ⋯ menu holds CHAT actions only: search, open a project, tiles and the window menu are not in it (the search icon, ⌘K and their keys keep them)', async () => {
  mockMatchMedia(() => true);
  const { user } = renderWithIdx(ui, { state: { ...base, windowProjectIds: ['p1', 'p2'], projects: { ...base.projects, p2: makeProject({ id: 'p2', name: 'other', kind: 'repo' }) } } });
  await user.click(screen.getByRole('button', { name: 'More chat actions' }));
  expect(await screen.findByRole('menuitem', { name: /^Rename/ })).toBeInTheDocument();
  for (const global of [/^Search/, /Open a project as a tab/, /New window/, /tiles|Tiles|board/i, /Keeping this Mac awake/]) expect(screen.queryByRole('menuitem', { name: global })).toBeNull();
});

it('IDX-1160: Settings and Home have no chat: the bar names no page of its own and keeps its own more menu', async () => {
  mockMatchMedia(() => true);
  const { user, unmount } = renderWithIdx(<TopBar />, { state: { ...base, view: 'settings', sidebarOpen: false } }); // ticket 1899: Search is in this menu only while the sidebar is hidden
  expect(screen.queryByTestId('topbar-title')).toBeNull(); // the title belongs in the dialog, not over the page behind it
  expect(screen.queryByTestId('topbar-project')).toBeNull();
  await user.click(screen.getByTestId('topbar-more'));
  expect(await screen.findByRole('menuitem', { name: /^Search/ })).toBeInTheDocument();
  unmount();
  renderWithIdx(<TopBar />, { state: { ...base, view: 'home' } });
  expect(screen.queryByTestId('topbar-title')).toBeNull();
});

it('IDX-1183 R3-27: the header has no search icon (⌘K and the page menu still open the palette)', () => {
  mockMatchMedia(() => true);
  renderWithIdx(ui, { state: base });
  expect(screen.queryByTestId('topbar-search')).toBeNull();
});

it('IDX-1207: with a project in front and no chat yet, ⋯ offers New chat in terminal (⌥⌘T) and it opens the terminal Start card', async () => {
  mockMatchMedia(() => true);
  const { user, store } = renderWithIdx(<TopBar />, { state: { ...base, activeSessionByProject: { p1: null }, sessions: {}, messages: {}, profiles: [claude], draft: { model: null, mode: 'ask' as const, profileId: claude.id } } });
  await user.click(screen.getByTestId('topbar-more'));
  await user.click(await screen.findByRole('menuitem', { name: new RegExp(`^${TOP_BAR.copy.newTerminalChat}`) }));
  expect(store.getState().draft.surface).toBe('terminal');
});

it('IDX-1207, IDX-1899: a started Claude chat offers its terminal as the header\'s Chat | Terminal switch with its own key (⌥⌘.), not again in ⋯', async () => {
  mockMatchMedia(() => true);
  const { user } = renderWithIdx(ui, { state: base });
  await user.click(screen.getByRole('button', { name: 'More chat actions' }));
  await screen.findByRole('menuitem', { name: /^All actions/ });
  expect(screen.queryByRole('menuitem', { name: new RegExp(`^${CHAT_ACTIONS.showTerminal.label}`) })).toBeNull();
  await user.keyboard('{Escape}');
  await user.hover(screen.getByTestId('chat-cli-toggle'));
  await waitFor(() => expect(screen.getByRole('tooltip')).toHaveTextContent('⌘⌥.'));
});

const claude = makeProfile();

// ticket 1274 (real-app sweep D37): the pane buttons open beside a chat; the empty New chat page has none behind it, so it shows none.
it('the empty New chat page has no pane buttons; a chat in front has them', () => {
  mockMatchMedia(() => true);
  const { unmount } = renderWithIdx(<TopBar />, { state: { ...base, view: 'chat' as const, activeSessionByProject: { p1: null }, sessions: {}, messages: {} } });
  expect(screen.queryByTestId('panel-toggles')).toBeNull();
  unmount();
  renderWithIdx(<TopBar />, { state: { ...base, view: 'chat' as const } });
  expect(screen.getByTestId('panel-toggles')).toBeInTheDocument();
});

// IDX-1680: usage shows in the chat header meter and the sidebar footer only; the top bar draws no second copy.
it('the top bar mounts no usage strip', () => {
  expect(readFileSync(join(__dirname, 'TopBar.tsx'), 'utf8')).not.toMatch(/UsageStrip/);
});
