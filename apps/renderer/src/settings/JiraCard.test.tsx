import { screen, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import type { JiraStatus, LabRow } from '@idx/protocol/schemas';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { JiraCard } from './JiraCard';

const labRow = (state: LabRow['state']): LabRow => ({ id: JIRA_LINKS.labId, name: 'Jira and PR beside the chat', what: 'w', writes: 'Reads only.', since: '0.1.60', ships: 'limited', limited: { kind: 'projects' }, state, projects: [], cap: null });
const none: JiraStatus = { enabled: true, configured: false, site: null, email: null, tokenHint: null };
afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

describe('Settings ▸ Connections ▸ Jira (IDX-726)', () => {
  it('saves site, email and token through the host, clears the token box, and never shows the token back', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('on')] }, load: 'ready' });
    const saved: JiraStatus = { enabled: true, configured: true, site: 'https://t.example.net', email: 'me@example.com', tokenHint: '••••9f3a' };
    const client = createFakeHost({ 'jira.status': () => none, 'jira.save': () => saved });
    const { user } = renderWithIdx(<JiraCard />, { client });
    expect(screen.queryByLabelText(JIRA_LINKS.copy.site)).toBeNull();
    expect(screen.getByTestId('jira-fold')).toHaveTextContent('Not connected');
    await user.click(screen.getByTestId('jira-fold').querySelector('button')!); // ticket 1327: the form is one closed row until opened
    const save = screen.getByRole('button', { name: JIRA_LINKS.copy.save });
    expect(save).toBeDisabled();
    await user.type(screen.getByLabelText(JIRA_LINKS.copy.site), 't.example.net');
    await user.type(screen.getByLabelText(JIRA_LINKS.copy.email), 'me@example.com');
    await user.type(screen.getByLabelText(JIRA_LINKS.copy.token), 'ATATT-secret');
    expect(screen.getByLabelText(JIRA_LINKS.copy.token)).toHaveAttribute('type', 'password');
    await user.click(save);
    expect(client.calls.find((c) => c.method === 'jira.save')?.params).toEqual({ site: 't.example.net', email: 'me@example.com', token: 'ATATT-secret' });
    expect((await screen.findAllByText(JIRA_LINKS.copy.connected('https://t.example.net', 'me@example.com'))).length).toBeGreaterThan(0);
    expect(screen.getByLabelText(JIRA_LINKS.copy.token)).toHaveValue('');
    expect(document.body.textContent).not.toContain('ATATT-secret');
  });

  it('keeps the saved token when only the site changes, removes on request, and shows the host\'s refusal', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('on')] }, load: 'ready' });
    const have: JiraStatus = { enabled: true, configured: true, site: 'https://t.example.net', email: 'me@example.com', tokenHint: '••••9f3a' };
    const client = createFakeHost({ 'jira.status': () => have, 'jira.save': () => { throw new Error(JIRA_LINKS.copy.badSite); }, 'jira.clear': () => none });
    const { user } = renderWithIdx(<JiraCard />, { client });
    expect(await screen.findByText(JIRA_LINKS.copy.connected('https://t.example.net', 'me@example.com'))).toBeInTheDocument();
    await user.click(screen.getByTestId('jira-fold').querySelector('button')!); // ticket 1327: the form is one closed row until opened
    expect(await screen.findByDisplayValue('https://t.example.net')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: JIRA_LINKS.copy.save }));
    expect(client.calls.find((c) => c.method === 'jira.save')?.params).toEqual({ site: 'https://t.example.net', email: 'me@example.com' });
    expect(await screen.findByRole('alert')).toHaveTextContent(JIRA_LINKS.copy.badSite);
    await user.click(screen.getByRole('button', { name: JIRA_LINKS.copy.remove }));
    // Remove asks first: nothing is cleared until the dialog is confirmed
    const dialog = await screen.findByRole('dialog');
    expect(client.calls.find((c) => c.method === 'jira.clear')).toBeUndefined();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(client.calls.find((c) => c.method === 'jira.clear')).toBeUndefined();
    await user.click(screen.getByRole('button', { name: JIRA_LINKS.copy.remove }));
    await user.click(within(await screen.findByRole('dialog')).getByTestId('danger-confirm'));
    expect(client.calls.find((c) => c.method === 'jira.clear')?.params).toEqual({});
    expect(await screen.findByText(JIRA_LINKS.copy.notConnected)).toBeInTheDocument();
  });

  it('says where each credential lives; a snapshot that says Off does not hide the card', async () => {
    useLabsStore.setState({ snapshot: { features: [labRow('off')] }, load: 'ready' });
    const { user } = renderWithIdx(<JiraCard />, { client: createFakeHost({ 'jira.status': () => none }) });
    await user.click(screen.getByTestId('jira-fold').querySelector('button')!); // ticket 1327: the form is one closed row until opened
    await user.click(screen.getByRole('button', { name: 'Details' }));
    for (const line of JIRA_LINKS.copy.whereLines) expect(document.querySelector('[data-jira-where]')!.textContent).toContain(line.replace(/`/g, ''));
    expect(screen.queryByText(JIRA_LINKS.copy.switchOff)).toBeNull();
    expect(document.querySelector('[data-jira-off]')).toBeNull();
  });
});
