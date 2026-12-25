import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import type { LabRow } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { getPreloadMock } from '../test/preloadMock';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { filesViewOf, paneKey } from '../panes/paneStore';
import { LinkChips, useChatLinks } from './LinkChips';
import { setPanelOpener } from '../links/openLink';

// the shared preload mock: a module mock here does not reach the copy the test setup already loaded
const open = () => vi.mocked(getPreloadMock().openExternal);

const labRow = (state: LabRow['state']): LabRow => ({ id: JIRA_LINKS.labId, name: 'Jira and PR beside the chat', what: 'w', writes: 'Reads only.', since: '0.1.60', ships: 'limited', limited: { kind: 'projects' }, state, projects: [], cap: null });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); open().mockClear(); });

function Probe() {
  const { ticket, pr, checks } = useChatLinks('s1');
  return <LinkChips ticket={ticket} pr={pr} checks={checks} sessionId="s1" />;
}
const state = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) } };
const pr = { number: 42, state: 'OPEN' as const, checks: 'failing' as const, draft: false, url: 'https://github.com/o/r/pull/42' };
const ticket = { key: 'IDX-123', url: 'https://t.example.net/browse/IDX-123', summary: 'Fix the login' };

describe('Ticket chip and PR beside the chat (IDX-726 / IDX-627)', () => {
  it('shows the ticket key and the PR with its check state in words; each opens in the browser', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('on')] }, load: 'ready' });
    const { user, store } = renderWithIdx(<Probe />, { client: createFakeHost({ 'jira.chat': () => ticket, 'pr.status': () => pr }), state });
    const t = await screen.findByRole('button', { name: /IDX-123/ });
    expect(t).toHaveTextContent('IDX-123');
    const p = await screen.findByRole('button', { name: /PR #42/ });
    expect(p).toHaveTextContent('#42');
    expect(p).toHaveTextContent('Checks failing'); // the word, with a cross beside it: never colour alone
    expect(p).toHaveAttribute('data-glyph', 'fail');
    expect(p).toHaveAttribute('data-pr-checks', 'failing');
    await user.click(t);
    expect(open().mock.calls).toEqual([[ticket.url]]);
    // ticket 1166: the PR chip opens Changes with the checks unfolded (the Changes view's ship bar shows them), it no longer leaves for the browser.
    await user.click(p);
    expect(open().mock.calls).toEqual([[ticket.url]]);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'files' }); // ticket 1930: Changes is a view inside Files
    expect(filesViewOf(paneKey(store.getState()))).toBe('changes');
  });

  it('ticket 1569: a plain click on the ticket chip opens the built-in browser, not the system', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('on')] }, load: 'ready' });
    const panel = vi.fn(() => true);
    setPanelOpener(panel);
    try {
      const { user } = renderWithIdx(<Probe />, { client: createFakeHost({ 'jira.chat': () => ticket, 'pr.status': () => pr }), state });
      await user.click(await screen.findByRole('button', { name: /IDX-123/ }));
      expect(panel.mock.calls).toEqual([[ticket.url]]);
      expect(open()).not.toHaveBeenCalled();
    } finally { setPanelOpener(null); }
  });

  it('shows nothing when there is no tag and no PR (gh missing or signed out answers null)', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('on')] }, load: 'ready' });
    const client = createFakeHost({ 'jira.chat': () => null, 'pr.status': () => null });
    renderWithIdx(<Probe />, { client, state });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'pr.status')).toBe(true));
    expect(screen.queryByTestId('link-chips')).toBeNull();
  });

  it('asks once while the turn is working and does not keep polling', async () => {
    vi.useFakeTimers();
    useLabsStore.setState({ snapshot: { features: [labRow('on')] }, load: 'ready' });
    const client = createFakeHost({ 'jira.chat': () => ticket, 'pr.status': () => pr });
    const working = { ...state, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) } };
    renderWithIdx(<Probe />, { client, state: working });
    await vi.waitFor(() => expect(client.calls.filter((c) => c.method === 'pr.status')).toHaveLength(1));
    await vi.advanceTimersByTimeAsync(JIRA_LINKS.gh.pollMs * 3);
    expect(client.calls.filter((c) => c.method === 'pr.status')).toHaveLength(1);
    vi.useRealTimers();
  });

  it('still asks the host when a snapshot says the switch is Off', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('off')] }, load: 'ready' });
    const client = createFakeHost({ 'jira.chat': () => ticket, 'pr.status': () => pr });
    renderWithIdx(<Probe />, { client, state });
    await waitFor(() => expect(client.calls.some((c) => c.method === 'jira.chat')).toBe(true));
    expect(client.calls.some((c) => c.method === 'pr.status')).toBe(true);
    expect(await screen.findByTestId('link-chips')).toBeTruthy();
  });
});
