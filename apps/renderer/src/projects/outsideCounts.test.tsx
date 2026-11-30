import { screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { resetOutsideCounts } from './outsideCounts';
import { ProjectsTable } from './ProjectsTable';

const N = 68;
const projects = Object.fromEntries(Array.from({ length: N }, (_, i) => [`p${i}`, makeProject({ id: `p${i}`, name: `project-${i}`, kind: 'repo', path: `/code/project-${i}` })]));
const state = { recentLoad: { status: 'ready' as const, error: null }, projects, sessions: {} };
const table = (props: { selectedId?: string | null } = {}) => <ProjectsTable onAllChats={() => undefined} onAdd={() => undefined} onSelect={() => undefined} {...props} />;

beforeEach(() => { resetOutsideCounts(); });
afterEach(() => { resetOutsideCounts(); });

describe('IDX-1555 the Projects table counts chats the agents saved', () => {
  it('asks the host once for all rows (not once per row) and shows "N from terminals" only where there is a count', async () => {
    const counts = { known: true, folders: [{ folder: '/code/project-0', chats: 12, lastActivityAt: Date.now() }, { folder: '/code/project-1/', chats: 1, lastActivityAt: Date.now() }, { folder: '/elsewhere', chats: 5, lastActivityAt: Date.now() }] };
    const client = createFakeHost({ 'recall.counts': () => counts } as never);
    renderWithIdx(table(), { state, client });
    await waitFor(() => expect(screen.getAllByTestId('projects-col-terminals').length).toBe(2));
    const texts = screen.getAllByTestId('projects-col-terminals').map((e) => e.textContent);
    expect(texts).toContain('12 from terminals');
    expect(texts).toContain('1 from a terminal');
    expect(client.calls.filter((c) => c.method === 'recall.counts')).toHaveLength(1);
    expect(client.calls.filter((c) => c.method.startsWith('recall.') || c.method.startsWith('outside.'))).toHaveLength(1);
    window.dispatchEvent(new Event('focus')); // inside the minimum gap: no second call
    await new Promise((r) => setTimeout(r, 20));
    expect(client.calls.filter((c) => c.method === 'recall.counts')).toHaveLength(1);
  });

  it('unknown shows nothing, never 0', async () => {
    const client = createFakeHost({ 'recall.counts': () => ({ known: false, folders: [] }) } as never);
    renderWithIdx(table(), { state, client });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'recall.counts')).toBe(true));
    await screen.findAllByText(/project-0/);
    expect(screen.queryByTestId('projects-col-terminals')).toBeNull();
    expect(screen.queryByText(/^0 from/)).toBeNull();
  });
});
