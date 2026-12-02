import { MASTER_CHAT } from '@idx/protocol/config-master';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { Sidebar } from '../sidebar/Sidebar';
import { createFakeHost } from '../test/fakeHost';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { AppMasterRow } from './AppMasterRow';

const lab = (on: boolean) => ({ features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state: on ? ('on' as const) : ('off' as const), projects: [], cap: null }] });
const ready = { recentLoad: { status: 'ready' as const, error: null } };
const project = makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/code/site' });
const appProject = makeProject({ id: 'app', name: 'Master', kind: 'sandbox' });
const appMaster = makeSession({ id: 'am', projectId: 'app', title: 'all', role: 'master', masterScope: 'all', providerSessionId: 'prov-am' });
beforeEach(() => { useLabsStore.setState({ snapshot: lab(true), load: 'ready' }); });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('ticket 1563: the pinned app master row', () => {
  it('shows under New chat and Search only while the switch is on, with the host count', async () => {
    const client = createFakeHost({ 'work.counts': () => ({ open: 4, needsYou: 1, done: 0 }) });
    renderWithIdx(<Sidebar />, { client, state: { ...ready, projects: { p1: project }, sessions: {}, windowProjectIds: ['p1'], activeProjectId: null } });
    const row = await screen.findByRole('button', { name: new RegExp(MASTER_CHAT.appMaster.row.label) });
    expect(row).toHaveAttribute('data-app-master-row');
    await waitFor(() => expect(within(row).getByLabelText('4 open across all projects')).toHaveTextContent('4 open'));
    const search = screen.getByRole('button', { name: /^Search/ });
    expect(search.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
  it('IDX-1611: the figure names its scope, and a slow old answer never overwrites a newer one', async () => {
    let n = 0;
    const slow: Array<(v: { open: number; needsYou: number; done: number }) => void> = [];
    const client = createFakeHost({ 'work.counts': () => { n += 1; return n === 1 ? new Promise((r) => { slow.push(r as never); }) : { open: 9, needsYou: 0, done: 0 }; } });
    renderWithIdx(<AppMasterRow />, { client, state: ready });
    // first read is still in flight; an event read answers first
    await waitFor(() => expect(n).toBe(1));
    act(() => { client.emit('work.changed', { itemIds: [], at: 0 }); });
    const row = await screen.findByRole('button', { name: new RegExp(MASTER_CHAT.appMaster.row.label) });
    await waitFor(() => expect(within(row).getByLabelText('9 open across all projects')).toBeTruthy());
    await act(async () => { slow[0]!({ open: 297, needsYou: 0, done: 0 }); await Promise.resolve(); });
    expect(within(row).getByLabelText('9 open across all projects')).toBeTruthy();
    expect(within(row).queryByLabelText(/297/)).toBeNull();
    // narrow sidebar: the word is a separate part the container query hides, the number stays
    expect(row.querySelector('[data-master-open]')?.textContent).toBe('9 open');
    expect(row.querySelector('[data-open-word]')?.className).toContain('@max-sidebar-narrow:hidden');
  });
  it('is not drawn while the switch is off, and no work call is made', async () => {
    useLabsStore.setState({ snapshot: lab(false), load: 'ready' });
    const client = createFakeHost({});
    renderWithIdx(<AppMasterRow />, { client, state: ready });
    await act(async () => { await Promise.resolve(); });
    expect(document.querySelector('[data-app-master-row]')).toBeNull();
    expect(client.calls.some((c) => c.method === 'work.counts')).toBe(false);
  });
  it('with no app master yet a click creates nothing (it opens Home, where the first send makes it)', async () => {
    const client = createFakeHost({ 'master.get': () => ({ sessionId: null }), 'work.counts': () => ({ open: 0, needsYou: 0, done: 0 }) });
    const { user, store } = renderWithIdx(<AppMasterRow />, { client, state: { ...ready, view: 'chat' } });
    await user.click(await screen.findByRole('button', { name: new RegExp(MASTER_CHAT.appMaster.row.label) }));
    await waitFor(() => expect(store.getState().view).toBe('home'));
    expect(client.calls.some((c) => c.method === 'session.create' || c.method === 'master.ensure')).toBe(false);
  });
  it('with an app master a click opens that chat', async () => {
    const client = createFakeHost({ 'work.counts': () => ({ open: 0, needsYou: 0, done: 0 }) });
    const { user, store } = renderWithIdx(<AppMasterRow />, { client, state: { ...ready, projects: { app: appProject }, sessions: { am: appMaster } } });
    await user.click(await screen.findByRole('button', { name: new RegExp(MASTER_CHAT.appMaster.row.label) }));
    await waitFor(() => expect(store.getState().activeSessionByProject.app).toBe('am'));
  });
});
