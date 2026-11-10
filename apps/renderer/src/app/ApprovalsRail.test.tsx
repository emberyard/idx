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
  expect(screen.queryByRole('region', { name: 'Needs you' })).toBeNull();
});

it('a dismissed error is gone from the rail', () => {
  // ticket 1159: the question chat 'q' (status needs_you) still waits with no item; only the dismissed error 'e' is gone, so settle 'q' too.
  renderWithIdx(<ApprovalsRail projectId="p1" />, { state: { ...ready, sessions: { ...sessions, q: { ...sessions.q, status: 'idle' } }, attention: [] } });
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

// IDX-585: the rail shows the host's verdict too.
it('a serious request is red with its reason and an octagon; a caution one stays amber', () => {
  const permissions = {
    q: [makePermission({ id: 'rm', sessionId: 'q', ts: 9, title: 'Delete build folder?', risk: { level: 'serious', reason: 'Deletes the whole project folder' } }),
      makePermission({ id: 'ci', sessionId: 'q', ts: 1, title: 'Run pnpm test?', risk: { level: 'safe', reason: 'Runs a project script' } })],
  };
  renderWithIdx(<ApprovalsRail projectId="p1" />, { state: { ...ready, attention: [], permissions } });
  const rail = screen.getByTestId('approvals-rail');
  const chat = rail.querySelector('[data-rail-chat]')!;
  expect(chat).toHaveAttribute('data-risk', 'serious');
  expect(chat.className).toMatch(/border-error/);
  expect(chat.querySelector('[data-glyph="approval-serious"]')).not.toBeNull();
  expect(rail.querySelector('[data-rail-request="rm"]')).toHaveTextContent('High risk: Deletes the whole project folder');
  expect(rail.querySelector('[data-rail-request="ci"]')).toHaveTextContent('Low risk: Runs a project script');
});
it('without a verdict the rail keeps its amber look', () => {
  renderWithIdx(<ApprovalsRail projectId="p1" />, { state: { ...ready, attention: [], permissions: { q: [makePermission({ id: 'x', sessionId: 'q' })] } } });
  const chat = screen.getByTestId('approvals-rail').querySelector('[data-rail-chat]')!;
  expect(chat.className).toMatch(/border-warning-border/);
  expect(chat.querySelector('[data-glyph="approval"]')).not.toBeNull();
});
it('the sidebar row takes the glyph of the most serious waiting request', () => {
  const permissions = { q: [makePermission({ id: 'rm', sessionId: 'q', risk: { level: 'serious', reason: 'x' } })] };
  renderWithIdx(<Sidebar />, { state: { ...ready, attention: [], permissions } });
  expect(document.querySelector('[data-glyph="approval-serious"]')).not.toBeNull();
});
