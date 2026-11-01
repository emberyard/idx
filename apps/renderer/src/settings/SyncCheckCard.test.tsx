import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SYNC_CHECK } from '@idx/protocol/config-sync-check';
import type { LabRow, SyncCheckResult } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { SyncCheckCard } from './SyncCheckCard';

const C = SYNC_CHECK.copy;
const lab = (state: 'off' | 'limited' | 'on'): LabRow => ({ id: SYNC_CHECK.labId, name: 'Sync check', what: '', writes: 'Nothing.', since: '0.1.60', ships: 'limited', limited: { kind: 'projects' }, state, projects: [], cap: null, retired: false } as unknown as LabRow);
const setLab = (state: 'off' | 'limited' | 'on'): void => { useLabsStore.setState({ snapshot: { features: [lab(state)] }, load: 'ready' }); };
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); });

const result: SyncCheckResult = {
  enabled: true, ranAt: Date.now(), more: 3,
  counts: { projects: 2, commits: 14, chats: 5 },
  notes: [{ code: 'jira-off', text: C.notes.jiraOff }],
  findings: [
    { id: 'commit-no-key:p1:abc', rule: 'commit-no-key', projectId: 'p1', projectName: 'idx', title: 'fix the sidebar (#102)', detail: C.rules['commit-no-key'].hint, ticketKey: null, at: 1, open: { kind: 'url', url: 'https://github.com/o/r/pull/102', label: C.openPr } },
    { id: 'chat-no-pr:s1', rule: 'chat-no-pr', projectId: 'p1', projectName: 'idx', title: 'IDX-7 sync', detail: C.detail.chatNoPr('IDX-7', 2), ticketKey: 'IDX-7', at: 1, open: { kind: 'chat', projectId: 'p1', sessionId: 's1', label: C.openChat } },
    { id: 'docs-missing:p1:def', rule: 'docs-missing', projectId: 'p1', projectName: 'idx', title: 'IDX-6: thing', detail: C.detail.docs(1), ticketKey: 'IDX-6', at: 1, open: null },
  ],
};

describe('Sync check card (ticket 520)', () => {
  it('stays on the page when a snapshot says the Labs switch is Off', () => {
    setLab('off');
    const { container } = renderWithIdx(<SyncCheckCard />);
    expect(container.querySelector('[data-sync-check]')).not.toBeNull();
    expect(screen.getByText(C.notRun)).toBeInTheDocument();
  });

  it('reads nothing until asked, then lists the findings by rule with the notes and the cap', async () => {
    setLab('on');
    const calls: unknown[] = [];
    const client = createFakeHost({ 'syncCheck.run': (p: unknown) => { calls.push(p); return result; } });
    const { user } = renderWithIdx(<SyncCheckCard />, { client });
    expect(calls).toEqual([]);
    expect(screen.getByText(C.notRun)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: C.run }));
    await screen.findByText(C.checked(2, 14, 5), { exact: false });
    expect(calls).toEqual([{}]);
    for (const r of ['commit-no-key', 'chat-no-pr', 'docs-missing'] as const) expect(document.querySelector(`[data-sync-rule=${r}]`)).not.toBeNull();
    expect(document.querySelector('[data-sync-rule=merged-not-done]')).toBeNull();
    expect(document.querySelector('[data-sync-note=jira-off]')?.textContent).toBe(C.notes.jiraOff);
    expect(document.querySelector('[data-sync-more]')?.textContent).toBe(C.more(3));
    // The next click is a refresh, and the button now says Check again.
    await user.click(screen.getByRole('button', { name: C.again }));
    await waitFor(() => expect(calls).toEqual([{}, { refresh: true }]));
  });

  it('one click opens the chat in IDX, or the pull request in the browser; a line with nothing to open has no button', async () => {
    setLab('limited');
    const client = createFakeHost({ 'syncCheck.run': () => result });
    const { user, store } = renderWithIdx(<SyncCheckCard />, { client, state: { view: 'settings' } });
    await user.click(screen.getByRole('button', { name: C.run }));
    const pr = await waitFor(() => { const el = document.querySelector('[data-sync-finding="commit-no-key:p1:abc"]'); if (!el) throw new Error('no row'); return el as HTMLElement; });
    await user.click(within(pr).getByRole('button', { name: C.openPr }));
    expect(vi.mocked(pm().openExternal)).toHaveBeenCalledWith('https://github.com/o/r/pull/102');
    const docs = document.querySelector('[data-sync-finding="docs-missing:p1:def"]') as HTMLElement;
    expect(within(docs).queryByRole('button')).toBeNull();
    const chat = document.querySelector('[data-sync-finding="chat-no-pr:s1"]') as HTMLElement;
    await user.click(within(chat).getByRole('button', { name: C.openChat }));
    await waitFor(() => expect(store.getState().view).toBe('chat'));
    expect(vi.mocked(pm().openExternal)).toHaveBeenCalledTimes(1); // the chat opened in IDX, not the browser
  });

  it('says plainly when nothing drifted, and when the check could not run', async () => {
    setLab('on');
    const clean: SyncCheckResult = { enabled: true, ranAt: Date.now(), findings: [], more: 0, notes: [], counts: { projects: 1, commits: 3, chats: 0 } };
    const a = renderWithIdx(<SyncCheckCard />, { client: createFakeHost({ 'syncCheck.run': () => clean }) });
    await a.user.click(screen.getByRole('button', { name: C.run }));
    expect(await screen.findByText(C.clean)).toBeInTheDocument();
    a.unmount();
    const b = renderWithIdx(<SyncCheckCard />, { client: createFakeHost({ 'syncCheck.run': () => { throw new Error('boom'); } }) });
    await b.user.click(screen.getByRole('button', { name: C.run }));
    expect(await screen.findByRole('alert')).toHaveTextContent(C.failed);
  });
});
