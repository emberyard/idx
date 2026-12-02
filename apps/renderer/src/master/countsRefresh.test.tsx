import { MASTER_CHAT } from '@idx/protocol/config-master';
import { act, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { useLabsStore } from '../store/labs';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { AppMasterRow } from './AppMasterRow';

const lab = { features: [{ id: MASTER_CHAT.labId, name: 'Work list', what: 'w', writes: 'w', since: '0.1.90', ships: 'on' as const, limited: { kind: 'projects' as const }, state: 'on' as const, projects: [], cap: null }] };
beforeEach(() => { useLabsStore.setState({ snapshot: lab, load: 'ready' }); });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); });

describe('IDX-1587: the "N open" count follows chat changes, not only the 20 s timer', () => {
  it('reads the count again after a chat state change (debounced), well before the fallback timer', async () => {
    let open = 1;
    const client = createFakeHost({ 'work.counts': () => ({ open, needsYou: 0, done: 0 }) });
    renderWithIdx(<AppMasterRow />, { client, state: { recentLoad: { status: 'ready', error: null } } });
    const row = await screen.findByRole('button', { name: new RegExp(MASTER_CHAT.appMaster.row.label) });
    await waitFor(() => expect(within(row).getByLabelText('1 open across all projects')).toBeTruthy());
    const reads = (): number => client.calls.filter((c) => c.method === 'work.counts').length;
    const before = reads();
    open = 3;
    act(() => { client.emit('session.event', { sessionId: 's1', type: 'status', status: 'working' }); client.emit('session.event', { sessionId: 's2', type: 'status', status: 'idle' }); });
    await waitFor(() => expect(within(row).getByLabelText('3 open across all projects')).toBeTruthy(), { timeout: MASTER_CHAT.refreshMs / 4 });
    expect(reads() - before).toBe(1); // the two events were folded into one read
    expect(MASTER_CHAT.chatChangeDebounceMs).toBeLessThan(MASTER_CHAT.refreshMs);
  });
});
