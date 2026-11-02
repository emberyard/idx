import { BG_AGENTS } from '@idx/protocol/config-bg-agents';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { BgAgentsDialog, splitForProject } from './BgAgentsDialog';
import { useBgAgentsView } from './state';

const C = BG_AGENTS.copy;
const NOW = Date.now();
const agent = (id: string, over: Record<string, unknown> = {}) => ({ id, name: `Agent ${id}`, status: 'running', startedAt: NOW - 120_000, lastLine: `line ${id}`, cwd: '/Users/r/fit', projectId: 'p1', ...over });
const result = (agents: unknown[], over: Record<string, unknown> = {}) => ({ enabled: true, state: 'ok', agents, dropped: 0, claudePath: '/bin/claude', readAt: NOW, ...over });
const setLab = (state: 'on' | 'off') => useLabsStore.setState({ snapshot: { features: [{ id: BG_AGENTS.labId, name: 'n', what: 'w', writes: 'x', since: '0.1.60', ships: 'off', limited: { kind: 'projects' }, state, projects: [], cap: null }] } as never, load: 'ready' });
const state = () => ({ activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', name: 'fit', kind: 'repo', path: '/Users/r/fit' }) }, terminals: {} });

beforeEach(() => { setLab('on'); act(() => useBgAgentsView.getState().open('p1')); });
afterEach(() => { act(() => useBgAgentsView.getState().close()); useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('ticket 236 Background agents view', () => {
  it('splits this project\'s agents from the rest, counted not listed', () => {
    expect(splitForProject([agent('a') as never, agent('b', { projectId: 'p2' }) as never, agent('c', { projectId: null }) as never], 'p1')).toMatchObject({ elsewhere: 2 });
  });

  it('lists name, started, status and last line for this project and counts the others', async () => {
    const client = createFakeHost({ 'bgAgents.list': (() => result([agent('a'), agent('b', { status: 'waiting', startedAt: null, lastLine: null }), agent('z', { projectId: 'p2' })])) as never });
    renderWithIdx(<BgAgentsDialog />, { client, state: state() as never });
    const a = await screen.findByText('Agent a');
    const row = a.closest('[data-bg-agent]') as HTMLElement;
    expect(within(row).getByText(C.status.running)).toBeTruthy();
    expect(within(row).getByText('line a')).toBeTruthy();
    expect(row.querySelector('[data-bg-started]')!.textContent).toMatch(/ago$/);
    const b = screen.getByText('Agent b').closest('[data-bg-agent]') as HTMLElement;
    expect(within(b).getByText(C.startedUnknown)).toBeTruthy();
    expect(within(b).getByText(C.lastNone)).toBeTruthy();
    expect(screen.queryByText('Agent z')).toBeNull();
    expect(document.querySelector('[data-bg-elsewhere]')!.textContent).toBe(C.otherProjects(1));
  });

  it('Stop asks first with Cancel focused; Cancel stops nothing; confirming calls the host once and says so', async () => {
    let stops = 0;
    const client = createFakeHost({
      'bgAgents.list': (() => result([agent('a')])) as never,
      'bgAgents.stop': (() => { stops++; return result([agent('a', { status: 'stopped' })], { stopped: 'stopped' }); }) as never,
    });
    const { user } = renderWithIdx(<BgAgentsDialog />, { client, state: state() as never });
    await screen.findByText('Agent a');
    await user.click(screen.getByRole('button', { name: C.stopLabel('Agent a') }));
    const q = await screen.findByRole('group', { name: C.stopQuestion('Agent a') });
    expect(stops).toBe(0);
    await waitFor(() => expect(document.activeElement).toBe(within(q).getByRole('button', { name: 'Cancel' })));
    await user.click(within(q).getByRole('button', { name: 'Cancel' }));
    expect(stops).toBe(0);
    await user.click(screen.getByRole('button', { name: C.stopLabel('Agent a') }));
    await user.click(within(await screen.findByRole('group', { name: C.stopQuestion('Agent a') })).getByRole('button', { name: 'Stop' }));
    await waitFor(() => expect(stops).toBe(1));
    await waitFor(() => expect(document.querySelector('[data-bg-status="stopped"]')).toBeTruthy());
    expect(screen.getByRole('button', { name: C.stopLabel('Agent a') }).hasAttribute('disabled')).toBe(true);
  });

  it('a stop the CLI did not confirm shows the plain note and keeps the row', async () => {
    const client = createFakeHost({ 'bgAgents.list': (() => result([agent('a')])) as never, 'bgAgents.stop': (() => result([agent('a')], { stopped: 'failed' })) as never });
    const { user } = renderWithIdx(<BgAgentsDialog />, { client, state: state() as never });
    await screen.findByText('Agent a');
    await user.click(screen.getByRole('button', { name: C.stopLabel('Agent a') }));
    await user.click(within(await screen.findByRole('group')).getByRole('button', { name: 'Stop' }));
    expect((await screen.findByRole('status')).textContent).toBe(C.stopFailed);
    expect(screen.getByText('Agent a')).toBeTruthy();
  });

  it('Peek shows the last lines from the host and does not open a terminal; a second press closes it', async () => {
    let peeks = 0;
    const client = createFakeHost({
      'bgAgents.list': (() => result([agent('a')])) as never,
      'bgAgents.peek': (() => { peeks++; return { enabled: true, state: 'ok', id: 'a', lines: ['hello from logs', 'second'], truncated: false }; }) as never,
    });
    const { store, user } = renderWithIdx(<BgAgentsDialog />, { client, state: state() as never });
    await screen.findByText('Agent a');
    expect(screen.getByText(C.replyNote)).toBeTruthy();
    await user.click(screen.getByRole('button', { name: C.peekLabel('Agent a') }));
    expect((await screen.findByText(/hello from logs/)).closest('[data-bg-peek]')?.getAttribute('data-bg-peek')).toBe('a');
    expect(peeks).toBe(1);
    expect(store.getState().terminals['p1']).toBeUndefined();
    await user.click(screen.getByRole('button', { name: C.peekLabel('Agent a') }));
    await waitFor(() => expect(document.querySelector('[data-bg-peek]')).toBeNull());
    expect(peeks).toBe(1);
  });

  it('Open adds a terminal tab running the CLI\'s attach for that id; a finished agent cannot be stopped', async () => {
    const client = createFakeHost({ 'bgAgents.list': (() => result([agent('a'), agent('d', { status: 'done' })])) as never });
    const { store, user } = renderWithIdx(<BgAgentsDialog />, { client, state: state() as never });
    await screen.findByText('Agent d');
    expect(screen.getByRole('button', { name: C.stopLabel('Agent d') }).hasAttribute('disabled')).toBe(true);
    await user.click(screen.getByRole('button', { name: C.openLabel('Agent a') }));
    const tab = store.getState().terminals['p1']?.[0];
    expect(tab?.launch).toEqual({ type: 'command', file: '/bin/claude', args: ['attach', 'a'] });
    expect(useBgAgentsView.getState().projectId).toBeNull();
  });

  it('Off says where to turn it on and asks the host nothing; an unreadable list is not shown as empty', async () => {
    setLab('off');
    const client = createFakeHost({ 'bgAgents.list': (() => result([])) as never });
    const r = renderWithIdx(<BgAgentsDialog />, { client, state: state() as never });
    expect((await screen.findByText(C.off))).toBeTruthy();
    expect(client.calls.filter((c) => c.method === 'bgAgents.list')).toHaveLength(0);
    r.unmount();
    setLab('on');
    renderWithIdx(<BgAgentsDialog />, { client: createFakeHost({ 'bgAgents.list': (() => result([], { state: 'unreadable' })) as never }), state: state() as never });
    expect(await screen.findByText(C.unreadable)).toBeTruthy();
    expect(screen.queryByText(C.empty)).toBeNull();
  });
});
