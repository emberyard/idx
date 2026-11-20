import { act, screen, within } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NeedsYouRail } from './NeedsYouRail';
import { ThisProject } from './ThisProject';
import { markMotionSettled } from '../ui';
import { LIST_CAPS, NEEDS_YOU } from '#config';

it('IDX-1215 D13: the open chat is highlighted in Needs you', () => {
  const now = Date.now();
  renderWithIdx(<NeedsYouRail />, {
    state: {
      activeProjectId: 'p1',
      activeSessionByProject: { p1: 's1' },
      projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Approval waiting' }) },
      attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'permission', since: now })],
    },
  });
  const row = screen.getByRole('button', { name: /Approval waiting/ });
  expect(row).toHaveAttribute('aria-current', 'true');
  expect(row).toHaveAttribute('data-selected', 'true');
});

it('a waiting chat stays in its project list, highlighted when open, and the approval mark is only in Needs you', () => {
  const now = Date.now();
  renderWithIdx(<><NeedsYouRail /><ThisProject projectId="p1" /></>, {
    state: {
      activeProjectId: 'p1',
      activeSessionByProject: { p1: 's1' },
      projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/a' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Approval waiting', status: 'needs_you', lastEventAt: now }) },
      attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'permission', since: now })],
      permissions: { s1: [makePermission({ id: 'r', sessionId: 's1', ts: now, risk: { level: 'safe', reason: 'Reads files' } })] },
    },
  });
  const project = screen.getByRole('region', { name: 'This project' });
  expect(within(project).getByRole('button', { name: /Approval waiting/ })).toHaveAttribute('data-selected', 'true');
  expect(document.querySelectorAll('[data-glyph="approval"]')).toHaveLength(1);
  expect(screen.getByTestId('needs-you-group').querySelector('[data-glyph="approval"]')).not.toBeNull();
});

it('renders nothing at all when nothing waits on you: no header, no empty line', () => {
  const { container } = renderWithIdx(<NeedsYouRail />);
  expect(container).toBeEmptyDOMElement();
  expect(screen.queryByText(/needs? you|need you/i)).toBeNull();
});

it('appears with the token motion when the first item arrives, and goes again when it clears', () => {
  markMotionSettled(); // after launch: a new arrival animates (at launch it would just be there)
  const { store, container } = renderWithIdx(<NeedsYouRail />, {
    state: { projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Ask me' }) } },
  });
  expect(container).toBeEmptyDOMElement();
  act(() => store.setState({ attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'question', since: Date.now() })] }));
  const rail = screen.getByRole('region', { name: 'Needs you' });
  expect(rail).toHaveClass('rail-in');
  expect(rail).toHaveTextContent('Ask me');
  act(() => store.setState({ attention: [] }));
  expect(container).toBeEmptyDOMElement();
});

it('lists attention across projects, urgent first, and jumps on click', async () => {
  const now = Date.now();
  const { user, store, client } = renderWithIdx(<NeedsYouRail />, {
    state: {
      activeProjectId: 'p1',
      projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }), p2: makeProject({ id: 'p2', name: 'site', kind: 'repo' }) },
      sessions: { s2: makeSession({ id: 's2', projectId: 'p2', title: 'Deploy preview' }) },
      attention: [
        { ...makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'done', since: now - 60_000 }) },
        { ...makeAttention({ sessionId: 's2', projectId: 'p2', kind: 'permission', since: now - 5 * 60_000 }), summary: 'Run pnpm deploy?' },
      ],
    },
  });
  const rows = screen.getAllByRole('button').filter((b) => !b.getAttribute('aria-label')?.startsWith('Dismiss'));
  expect(rows).toHaveLength(1);
  // IDX-1163: a row is the chat's title and its age; what it asks and where are the hover text.
  expect(rows[0]).toHaveTextContent('Deploy preview');
  // ticket 1164 (K2): the hover text sits on the kit Row's outer element, not on the button (no `title` on a control).
  expect(rows[0]!.closest('[data-needs-row]')).toHaveAttribute('title', 'Run pnpm deploy? \u00b7 site');
  expect(rows[0]!.closest('[data-needs-row]')).toHaveTextContent('5m'); // the age sits beside the row button (ticket 1176)
  expect(screen.getByRole('img', { name: 'Permission request' })).toBeInTheDocument();
  await user.click(rows[0]!);
  expect(store.getState().activeProjectId).toBe('p2');
  expect(store.getState().activeSessionByProject.p2).toBe('s2');
  expect(client.calls.some((c) => c.method === 'project.open')).toBe(true);
});

it('holds only permission / question / error: a finished session is not waiting on you', () => {
  const now = Date.now();
  renderWithIdx(<NeedsYouRail />, {
    state: {
      projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Shipped it', status: 'done' }) },
      attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'done', since: now })],
    },
  });
  expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
  expect(screen.queryByText('Shipped it')).toBeNull();
  expect(screen.queryByRole('button')).toBeNull();
});

it('IDX-295: lists every chat that waits, in every project including the one in front', () => {
  const now = Date.now();
  renderWithIdx(<NeedsYouRail />, {
    state: {
      activeProjectId: 'p1',
      projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }), p2: makeProject({ id: 'p2', name: 'web', kind: 'repo' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Here' }), s2: makeSession({ id: 's2', projectId: 'p2', title: 'Elsewhere' }) },
      attention: [
        makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'question', since: now }),
        makeAttention({ sessionId: 's2', projectId: 'p2', kind: 'permission', since: now }),
      ],
    },
  });
  expect(screen.queryByRole('button', { name: /^Dismiss/ })).toBeNull(); // IDX-1183 (UX-19): no x that changes nothing
  expect(screen.queryByLabelText('2 need you')).toBeNull(); // IDX-1183 (R2A2): the group has no count of its own; the Inbox row carries the one count
  expect(screen.getByTestId('needs-you-group').querySelector('[data-section-count]')).toBeNull();
  expect(screen.getByTestId('needs-you-group')).toHaveAttribute('data-count', '2');
});

it('IDX-1183 (UX-19): a waiting chat has no Dismiss button: it stays listed until it is answered (the x changed nothing, the chat still waited)', async () => {
  const now = Date.now();
  const { user, client } = renderWithIdx(<NeedsYouRail />, {
    state: {
      activeProjectId: null,
      projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Ask me' }) },
      attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'question', since: now })],
    },
  });
  expect(screen.queryByRole('button', { name: /Dismiss/ })).toBeNull();
  const row = screen.getByRole('button', { name: /Ask me/ });
  await user.hover(row);
  expect(screen.queryByRole('button', { name: /Dismiss/ })).toBeNull();
  expect(client.calls.some((c) => c.method === 'attention.dismiss')).toBe(false);
  expect(screen.getByText('Ask me')).toBeInTheDocument();
});

it('IDX-295: a quick chat waiting on you is listed too, named "Quick chat" rather than by its title twice', () => {
  const now = Date.now();
  renderWithIdx(<NeedsYouRail />, {
    state: {
      projects: { c1: makeProject({ id: 'c1', name: 'Name a theme', kind: 'sandbox' }), p2: makeProject({ id: 'p2', name: 'web', kind: 'repo' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'c1', title: 'Name a theme' }), s2: makeSession({ id: 's2', projectId: 'p2', title: 'Deploy' }) },
      attention: [
        makeAttention({ sessionId: 's1', projectId: 'c1', kind: 'permission', since: now }),
        makeAttention({ sessionId: 's2', projectId: 'p2', kind: 'permission', since: now }),
      ],
    },
  });
  const rail = screen.getByRole('region', { name: 'Needs you' });
  expect(rail).toHaveTextContent('Deploy');
  expect(rail).toHaveTextContent('Name a theme');
});

it('IDX-1163: 400 waiting chats are 400 rows (never capped, no "Show all"), the group scrolls inside itself, a click opens via openChat', async () => {
  const now = Date.now();
  const projects = { p2: makeProject({ id: 'p2', name: 'site', kind: 'repo' }) };
  const sessions = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`s${i}`, makeSession({ id: `s${i}`, projectId: 'p2', title: `Chat ${i}` })]));
  const attention = Array.from({ length: 400 }, (_, i) => makeAttention({ sessionId: `s${i}`, projectId: 'p2', kind: 'question', since: now - i }));
  const { user, store } = renderWithIdx(<NeedsYouRail />, { state: { activeProjectId: null, projects, sessions, attention } });
  const rail = screen.getByTestId('needs-you-group');
  expect(rail).toHaveAttribute('data-count', '400');
  expect(rail.querySelectorAll('[data-needs-row]')).toHaveLength(400);
  expect(screen.queryByRole('button', { name: /Show all/ })).toBeNull();
  expect(rail.querySelector('[data-needs-row]')!.parentElement).toHaveStyle({ maxHeight: `${LIST_CAPS.railExpandedRows * NEEDS_YOU.rowPx.one}px` });
  await user.click(screen.getByText('Chat 399'));
  expect(store.getState().activeSessionByProject.p2).toBe('s399');
});

const stoppedState = (title: string) => {
  const now = Date.now();
  return {
    liveKnown: true,
    live: {},
    projects: { p2: makeProject({ id: 'p2', name: 'site', kind: 'repo' }) },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p2', title: 'x' }) },
    attention: [{ ...makeAttention({ sessionId: 's1', projectId: 'p2', kind: 'question', since: now }), summary: title }],
  };
};

it('IDX-1163: a stopped chat says so in the hover text and the accessible name; the row stays one line', () => {
  renderWithIdx(<NeedsYouRail />, { state: stoppedState('Run npm publish?') });
  const row = screen.getAllByRole('button').find((b) => !b.getAttribute('aria-label')?.startsWith('Dismiss'))!;
  expect(row.closest('[data-needs-row]')).toHaveAttribute('title', 'Run npm publish? \u00b7 Stopped \u00b7 question waiting \u00b7 site');
  expect(row).toHaveAccessibleName(expect.stringContaining('Stopped'));
  expect(row.querySelector('[data-stopped]')).toHaveTextContent('x');
  expect(row.querySelector('[data-preview]')).toBeNull();
  expect(screen.queryByRole('button', { name: 'Dismiss x' })).toBeNull();
});

it('ticket 591: each risk level shows its own glyph on the rail row, and no verdict keeps the plain approval shape', () => {
  const cases = [['safe', 'approval'], ['caution', 'approval'], ['serious', 'approval']] as const; // IDX-1183 (R2-24): one shape for one meaning: every approval is the filled triangle on a list row (red is failed); the card says the risk
  for (const [level, glyph] of cases) {
    const { unmount } = renderWithIdx(<NeedsYouRail />, {
      state: {
        projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
        sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Ask me' }) },
        attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'permission', since: Date.now() })],
        permissions: { s1: [makePermission({ id: 'x', sessionId: 's1', risk: { level, reason: 'r' } })] },
      },
    });
    const g = screen.getByRole('img', { name: 'Permission request' });
    expect(g, level).toHaveAttribute('data-glyph', glyph);
    unmount();
  }
  renderWithIdx(<NeedsYouRail />, {
    state: {
      projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Ask me' }) },
      attention: [makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'permission', since: Date.now() })],
      permissions: { s1: [makePermission({ id: 'x', sessionId: 's1' })] },
    },
  });
  expect(screen.getByRole('img', { name: 'Permission request' })).toHaveAttribute('data-glyph', 'approval');
});
