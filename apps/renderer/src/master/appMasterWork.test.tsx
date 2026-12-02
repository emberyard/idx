import { MASTER_CHAT } from '@idx/protocol/config-master';
import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { WorkRow } from '../host/rpc';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { AppMasterWorkPanel, projectGroups } from './AppMasterWorkPanel';

const C = MASTER_CHAT.master.copy;
const lab = { features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state: 'on' as const, projects: [], cap: null }] };
const row = (o: Partial<WorkRow> & Pick<WorkRow, 'id' | 'title' | 'state'>): WorkRow => ({
  projectId: 'a', closed: o.state === 'done', priority: 'normal', priorityBy: 'person', ticket: null, group: null, onList: false, running: { helpers: 0, jobs: 0 }, newReply: false, createdAt: 1, updatedAt: 1, closedAt: null, createdBy: 'master',
  owner: { sessionId: `w-${o.id}`, missing: false, title: o.title, kind: 'claude', model: null }, chats: [], lastActivityAt: 1, did: null, needs: null, ...o,
});
beforeEach(() => { useLabsStore.setState({ snapshot: lab, load: 'ready' }); });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('IDX-1587: the CEO\'s Work column', () => {
  const rows = [
    row({ id: '1', title: 'Hi', state: 'open' }), row({ id: '2', title: 'Greeting', state: 'open', projectId: 'b' }),
    row({ id: '3', title: 'Reachouts', state: 'working', projectId: 'b' }), row({ id: '4', title: 'Needs an answer', state: 'needs_you' }),
    row({ id: '5', title: 'Planned item', state: 'open', onList: true }), row({ id: '6', title: 'Fresh reply', state: 'open', newReply: true, projectId: 'b' }), row({ id: '7', title: 'Shipped', state: 'done', onList: true }),
  ];

  it('groups by project, busiest first, and holds back chats nobody put on the list', () => {
    const { groups, hidden } = projectGroups(rows, false, 5);
    expect(groups.map((g) => [g.projectId, g.rows.map((r) => r.id), g.working, g.needsYou])).toEqual([['a', ['4', '5', '7'], 0, 1], ['b', ['3', '6'], 1, 0]]);
    expect(hidden).toBe(2);
    expect(projectGroups(rows, true, 5).groups.flatMap((g) => g.rows).length).toBe(7);
    expect(projectGroups(rows, false, 0).groups.flatMap((g) => g.rows.map((r) => r.id))).not.toContain('7');
  });

  it('shows project headers with counts, "Show all chats (N)" for the rest, and no tick on a row that is only open', async () => {
    const client = createFakeHost({ 'work.list': () => rows, 'work.counts': () => ({ open: 6, needsYou: 1, done: 1 }) });
    const { user } = renderWithIdx(<AppMasterWorkPanel />, { client, state: { projects: { a: makeProject({ id: 'a', name: 'alpha-long-project-name', kind: 'repo', path: '/a' }), b: makeProject({ id: 'b', name: 'beta', kind: 'repo', path: '/b' }) } } });
    await waitFor(() => expect(document.querySelectorAll('[data-work-project-head]')).toHaveLength(2));
    expect(document.querySelector('[data-work-project-head]')?.textContent).toContain(C.projectCounts(0, 1));
    expect(document.querySelectorAll('[data-work-item]')).toHaveLength(5);
    expect(document.querySelector('[data-work-item="5"]')?.parentElement?.querySelector('[aria-hidden]')).not.toBeNull();
    await user.click(screen.getByText(C.showAllChats(2)));
    expect(document.querySelectorAll('[data-work-item]')).toHaveLength(7);
    expect(screen.getByText(C.hideOtherChats)).toBeTruthy();
  });
});
