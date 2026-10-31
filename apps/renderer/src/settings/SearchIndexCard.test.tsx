import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SearchIndexStatus } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { SearchIndexCard, searchIndexLine } from './SearchIndexCard';

const st = (over: Partial<SearchIndexStatus> = {}): SearchIndexStatus => ({ enabled: true, state: 'ready', indexed: 1234, total: 1234, ...over });

describe('Settings > Data > search index (IDX-700)', () => {
  it('words for each state', () => {
    expect(searchIndexLine(st())).toBe('Ready. 1,234 messages indexed.');
    expect(searchIndexLine(st({ state: 'building', indexed: 5, total: 20 }))).toBe('Indexing… 5 of 20 messages');
    expect(searchIndexLine(st({ enabled: false, state: 'off' }))).toMatch(/^Off\./);
  });

  it('is on by default, shows the state, and the switch turns it off through the host', async () => {
    let cur = st();
    const client = createFakeHost({ 'search.status': () => cur, 'search.setEnabled': (p) => (cur = p.enabled ? st() : st({ enabled: false, state: 'off', indexed: 0, total: 0 })) });
    const { user } = renderWithIdx(<SearchIndexCard />, { client });
    const sw = await screen.findByRole('switch', { name: 'Index chat text for search' });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toBeChecked();
    expect(screen.getByText('Ready. 1,234 messages indexed.')).toBeInTheDocument();
    await user.click(sw);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'search.setEnabled')?.params).toEqual({ enabled: false }));
    expect(await screen.findByText(/^Off\./)).toBeInTheDocument();
    expect(screen.getByTestId('search-index-rebuild')).toBeDisabled();
  });

  it('Rebuild index asks the host and follows the progress', async () => {
    let cur = st();
    const client = createFakeHost({ 'search.status': () => cur, 'search.rebuild': () => (cur = st({ state: 'building', indexed: 0, total: 1234 })) });
    const { user } = renderWithIdx(<SearchIndexCard />, { client });
    const b = await screen.findByTestId('search-index-rebuild');
    await waitFor(() => expect(b).toBeEnabled());
    await user.click(b);
    await waitFor(() => expect(client.calls.some((c) => c.method === 'search.rebuild')).toBe(true));
    expect(await screen.findByText('Indexing… 0 of 1,234 messages')).toBeInTheDocument();
  });
});
