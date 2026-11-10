import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { SearchIndexStatus } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { SearchIndexRow, searchIndexLine } from './SearchIndexCard';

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
    const { user } = renderWithIdx(<SearchIndexRow />, { client });
    const sw = await screen.findByRole('switch', { name: 'Index chat text for search' });
    await waitFor(() => expect(sw).toBeEnabled());
    expect(sw).toBeChecked();
    expect(screen.getByText('Ready. 1,234 messages indexed.')).toBeInTheDocument();
    await user.click(sw);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'search.setEnabled')?.params).toEqual({ enabled: false }));
    expect(await screen.findByText(/^Off\./)).toBeInTheDocument();
  });

  it('has no Rebuild button: it moved to Diagnostics (ticket 1165)', async () => {
    renderWithIdx(<SearchIndexRow />, { client: createFakeHost({ 'search.status': () => st() }) });
    await screen.findByRole('switch', { name: 'Index chat text for search' });
    expect(screen.queryByTestId('search-index-rebuild')).toBeNull();
  });
});
