import { screen, waitFor } from '@testing-library/react';
import { act } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import type { JiraStatus, LabRow } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { useNewChatText } from '../store/newChatText';
import { TicketStart } from './TicketStart';

const P = '11111111-1111-4111-8111-111111111111';
const labRow = (state: LabRow['state'], projects: string[] = []): LabRow => ({ id: JIRA_LINKS.labId, name: 'Jira and PR beside the chat', what: 'w', writes: 'Reads only.', since: '0.1.60', ships: 'limited', limited: { kind: 'projects' }, state, projects, cap: null });
const status = (o: Partial<JiraStatus> = {}): JiraStatus => ({ enabled: true, configured: true, site: 'https://t.example.net', email: 'me@example.com', tokenHint: '••••9f3a', ...o });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); useNewChatText.setState({ key: null, text: '', attachments: 0 }); });

function setup(handlers: Record<string, (p: never) => unknown>, lab: LabRow = labRow('on')) {
  useLabsStore.setState({ snapshot: { features: [lab] }, load: 'ready' });
  const client = createFakeHost(handlers as never);
  const utils = renderWithIdx(<TicketStart />, { client, state: { activeProjectId: P, projects: { [P]: makeProject({ id: P, name: 'idx', kind: 'repo' }) } } });
  return { ...utils, client };
}
const type = (text: string) => act(() => { useNewChatText.setState({ key: P, text, attachments: 0 }); });

describe('New chat: start from a ticket key (IDX-726)', () => {
  it('offers to load only when the box holds exactly a ticket key, then puts title + description in the box and remembers the key', async () => {
    const { client, user, store } = setup({ 'jira.status': () => status(), 'jira.issue': () => ({ key: 'IDX-123', summary: 'Fix the login', description: 'Steps:\n- one', url: 'https://t.example.net/browse/IDX-123' }) });
    type('fix the login');
    expect(screen.queryByText(/Load/)).toBeNull();
    type('IDX-123');
    const btn = await screen.findByRole('button', { name: JIRA_LINKS.copy.loadTicket('IDX-123') });
    expect(client.calls.filter((c) => c.method === 'jira.issue')).toHaveLength(0); // nothing is fetched until the click
    await user.click(btn);
    expect(client.calls.find((c) => c.method === 'jira.issue')?.params).toEqual({ key: 'IDX-123', projectId: P });
    expect(store.getState().composerPut).toMatchObject({ key: P, text: 'IDX-123: Fix the login\n\nSteps:\n- one\n' });
    expect(store.getState().ticketPending).toEqual({ projectId: P, key: 'IDX-123' });
  });

  it('says where to set Jira up when it is not connected, and opens Settings ▸ Connections', async () => {
    const { user, store } = setup({ 'jira.status': () => status({ configured: false, site: null, email: null, tokenHint: null }) });
    type('IDX-5');
    await user.click(await screen.findByRole('button', { name: JIRA_LINKS.copy.openSettings }));
    expect(store.getState().view).toBe('settings');
    expect(store.getState().settingsSection).toBe('connections');
    expect(screen.queryByRole('button', { name: /Load/ })).toBeNull();
  });

  it('shows Jira\'s plain reason when loading fails and leaves the box alone', async () => {
    const { user, store } = setup({ 'jira.status': () => status(), 'jira.issue': () => { throw new Error(JIRA_LINKS.copy.reasons.notFound); } });
    type('IDX-404');
    await user.click(await screen.findByRole('button', { name: /Load IDX-404/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(JIRA_LINKS.copy.failed('IDX-404', JIRA_LINKS.copy.reasons.notFound));
    expect(store.getState().composerPut).toBeNull();
    expect(store.getState().ticketPending).toBeNull();
  });

  it('still offers the ticket when a stored switch is Off or Limited to other projects, and asks the host', async () => {
    const off = setup({ 'jira.status': () => status() }, labRow('off'));
    type('IDX-1');
    expect(await screen.findByRole('button', { name: JIRA_LINKS.copy.loadTicket('IDX-1') })).toBeTruthy();
    await waitFor(() => expect(off.client.calls.some((c) => c.method === 'jira.status')).toBe(true));
    off.unmount();
    const lim = setup({ 'jira.status': () => status() }, labRow('limited', ['other']));
    type('IDX-1');
    expect(await screen.findByRole('button', { name: JIRA_LINKS.copy.loadTicket('IDX-1') })).toBeTruthy();
    await waitFor(() => expect(lim.client.calls.some((c) => c.method === 'jira.status')).toBe(true));
  });
});
