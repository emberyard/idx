import { screen } from '@testing-library/react';
import { expect, it } from 'vitest';
import { makeAttention, makePermission, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from '../sidebar/Sidebar';
import { ApprovalsRail } from './ApprovalsRail';

// ticket 410: the in-project rail, the sidebar and the tab count one list of waiting chats.
const projects = { p1: makeProject({ id: 'p1', name: 'alpha', kind: 'repo' }) };
const sessions = {
  e: makeSession({ id: 'e', projectId: 'p1', title: 'Broken build', status: 'error' }),
  q: makeSession({ id: 'q', projectId: 'p1', title: 'Pick one', status: 'needs_you' }),
};
const ready = { boot: { status: 'ready' as const, error: null }, projects, sessions, activeProjectId: 'p1', windowProjectIds: ['p1'] };

it('never says "Nothing needs you" while a chat waits on an error or a question with no request in the store', () => {
  const attention = [makeAttention({ sessionId: 'e', projectId: 'p1', kind: 'error', since: 1 }), makeAttention({ sessionId: 'q', projectId: 'p1', kind: 'question', since: 2 })];
  renderWithIdx(<><Sidebar /><ApprovalsRail projectId="p1" /></>, { state: { ...ready, attention } });
  const rail = screen.getByTestId('approvals-rail');
  expect(rail).not.toHaveTextContent('Nothing needs you');
  expect(rail.querySelectorAll('[data-rail-chat]')).toHaveLength(2);
  expect(rail).toHaveTextContent('2'); // the badge counts chats, as the sidebar does
  expect(screen.getByRole('region', { name: 'Needs you' }).querySelectorAll('button[class*="flex-1"]')).toHaveLength(2);
});

it('a dismissed error is gone from the rail', () => {
  renderWithIdx(<ApprovalsRail projectId="p1" />, { state: { ...ready, attention: [] } });
  expect(screen.getByTestId('approvals-rail')).toHaveTextContent('Nothing needs you');
});

it('a chat with several requests is one waiting chat, headed by its newest request', () => {
  const permissions = { q: [makePermission({ id: 'old', sessionId: 'q', ts: 1, title: 'Old ask' }), makePermission({ id: 'new', sessionId: 'q', ts: 9, title: 'New ask' })] };
  renderWithIdx(<ApprovalsRail projectId="p1" />, { state: { ...ready, attention: [], permissions } });
  const rail = screen.getByTestId('approvals-rail');
  expect(rail.querySelectorAll('[data-rail-chat]')).toHaveLength(1);
  const asks = [...rail.querySelectorAll('[data-rail-request]')].map((n) => n.getAttribute('data-rail-request'));
  expect(asks).toEqual(['new', 'old']);
});
