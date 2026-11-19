import { screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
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
  <AppShell topBar={<TopBar strip={null} />} sidebar={<nav>side</nav>} panel={null} main={<SessionHeader />} />
);

it('IDX-1191: one project keeps its name in the bar, beside the chat title, with no tab strip', () => {
  mockMatchMedia(() => true);
  renderWithIdx(ui, { state: base });
  const bar = screen.getByRole('banner');
  expect(screen.getByTestId('topbar-project')).toHaveTextContent('site');
  expect(within(bar).getByRole('button', { name: 'Rename chat: Add farewell' })).toBeInTheDocument();
  expect(screen.queryByRole('tablist')).toBeNull();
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

it('IDX-1160: Settings and Home have no chat: the bar names the page and keeps its own more menu', async () => {
  mockMatchMedia(() => true);
  const { user, unmount } = renderWithIdx(<TopBar strip={null} />, { state: { ...base, view: 'settings' } });
  expect(screen.getByTestId('topbar-title')).toHaveTextContent('Settings');
  expect(screen.queryByTestId('topbar-project')).toBeNull();
  await user.click(screen.getByTestId('topbar-more'));
  expect(await screen.findByRole('menuitem', { name: /^Search/ })).toBeInTheDocument();
  unmount();
  renderWithIdx(<TopBar strip={null} />, { state: { ...base, view: 'home' } });
  expect(screen.getByTestId('topbar-title')).toHaveTextContent('Inbox');
});

it('IDX-1183 R3-27: the header has no search icon (⌘K and the page menu still open the palette)', () => {
  mockMatchMedia(() => true);
  renderWithIdx(ui, { state: base });
  expect(screen.queryByTestId('topbar-search')).toBeNull();
});
