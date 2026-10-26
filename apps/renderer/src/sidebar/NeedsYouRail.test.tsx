import { act, screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { NeedsYouRail } from './NeedsYouRail';
import { markMotionSettled } from '../ui';
import { NEEDS_YOU } from '#config';
import { mockMatchMedia } from '../test/media';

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
  expect(rows[0]).toHaveTextContent('Run pnpm deploy?');
  expect(rows[0]).toHaveTextContent('site');
  expect(rows[0]).toHaveTextContent('5m');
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
  expect(screen.getByRole('button', { name: 'Dismiss Here' })).toBeInTheDocument();
  expect(screen.getByRole('button', { name: 'Dismiss Elsewhere' })).toBeInTheDocument();
  expect(screen.getByLabelText('2 need you')).toBeInTheDocument();
});

it('each item has a hover × that dismisses it (attention.dismiss) without opening the session', async () => {
  const now = Date.now();
  const { user, store, client } = renderWithIdx(<NeedsYouRail />, {
    state: {
      activeProjectId: null,
      projects: { p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Ask me' }), s2: makeSession({ id: 's2', projectId: 'p1', title: 'Other' }) },
      attention: [
        makeAttention({ sessionId: 's1', projectId: 'p1', kind: 'question', since: now }),
        makeAttention({ sessionId: 's2', projectId: 'p1', kind: 'error', since: now }),
      ],
    },
  });
  const x = screen.getByRole('button', { name: 'Dismiss Ask me' });
  expect(x).toHaveClass('opacity-0');
  await user.click(x);
  expect(client.calls).toEqual([{ method: 'attention.dismiss', params: { sessionId: 's1' } }]);
  expect(store.getState().attention.map((a) => a.sessionId)).toEqual(['s2']);
  expect(store.getState().activeSessionByProject.p1).toBeUndefined();
  expect(screen.queryByText('Ask me')).toBeNull();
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

it('ticket 76: 400 waiting chats render a bounded rail, "Show all" windows them, the filter narrows them, a click opens via openChat', async () => {
  const now = Date.now();
  const projects = { p2: makeProject({ id: 'p2', name: 'site', kind: 'repo' }) };
  const sessions = Object.fromEntries(Array.from({ length: 400 }, (_, i) => [`s${i}`, makeSession({ id: `s${i}`, projectId: 'p2', title: `Chat ${i}` })]));
  const attention = Array.from({ length: 400 }, (_, i) => makeAttention({ sessionId: `s${i}`, projectId: 'p2', kind: 'question', since: now - i }));
  const { user, store } = renderWithIdx(<NeedsYouRail />, { state: { activeProjectId: null, projects, sessions, attention } });
  const rail = screen.getByRole('region', { name: 'Needs you' });
  expect(rail.querySelectorAll('button[type="button"]').length).toBeLessThan(20);
  await user.click(screen.getByRole('button', { name: 'Show all 400 waiting' }));
  const list = screen.getByRole('list', { name: 'Chats that need you' });
  expect(Number(list.getAttribute('data-rendered'))).toBeLessThan(60);
  await user.type(screen.getByRole('searchbox', { name: 'Filter chats that need you' }), 'Chat 399');
  expect(screen.getByRole('list', { name: 'Chats that need you' })).toHaveAttribute('data-total', '1');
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

it('IDX-426 narrow: the question is alone on its line; Stopped and the project are the hover text and the accessible name', () => {
  mockMatchMedia(() => false);
  renderWithIdx(<NeedsYouRail />, { state: stoppedState('Run npm publish?') });
  const row = screen.getAllByRole('button').find((b) => !b.getAttribute('aria-label')?.startsWith('Dismiss'))!;
  expect(row.querySelector('[data-preview]')).toBeNull();
  expect(row).toHaveAttribute('title', 'Run npm publish? · Stopped · question waiting · site');
  expect(row).toHaveTextContent('Run npm publish?');
  expect(row).toHaveTextContent('Stopped · question waiting · site');
  expect(row.parentElement).toHaveStyle({ height: `${NEEDS_YOU.rowPx.one}px` });
});

it('IDX-426 wide: the question is line 1 on its own; Stopped · project is line 2; the row is two lines tall', () => {
  mockMatchMedia(() => true);
  renderWithIdx(<NeedsYouRail />, { state: stoppedState('Run npm publish?') });
  const row = screen.getAllByRole('button').find((b) => !b.getAttribute('aria-label')?.startsWith('Dismiss'))!;
  const line2 = row.querySelector('[data-preview]')!;
  expect(line2).toHaveTextContent('Stopped · question waiting · site');
  expect(row.querySelector('[data-stopped]')).toHaveTextContent(/^Run npm publish\?$/);
  expect(row).not.toHaveAttribute('title');
  expect(row.parentElement).toHaveStyle({ height: `${NEEDS_YOU.rowPx.two}px` });
  expect(screen.getByRole('button', { name: 'Dismiss x' })).toBeInTheDocument();
});

it('ticket 591: each risk level shows its own glyph on the rail row, and no verdict keeps the plain approval shape', () => {
  const cases = [['safe', 'approval-safe'], ['caution', 'approval'], ['serious', 'approval-serious']] as const;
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
