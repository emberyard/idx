import { screen, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { COST_BAR } from '#config';
import type { LabRow } from '@idx/protocol/schemas';
import type { UsageCostBar } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { CostBar, costLabel } from './CostBar';

const empty: UsageCostBar = { chatUsd: null, dayUsd: null, chatTurns: 0, dayTurns: 0, chatUnpriced: 0, dayUnpriced: 0, chatTokens: null, dayTokens: null };
const lab = (state: LabRow['state']): LabRow => ({ id: COST_BAR.labId, name: 'Cost bar', what: 'w', writes: 'w', since: '0.1.60', ships: 'off', limited: { kind: 'projects' }, state, projects: state === 'limited' ? ['p1'] : [], cap: null });
afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

const session = { sessions: { s1: { id: 's1', projectId: 'p1', kind: 'claude', title: 'Chat', status: 'idle' } } };

describe('IDX-626 cost bar', () => {
  it('labels a reported dollar and never turns a missing one into zero', () => {
    expect(costLabel(1.5)).toBe('$1.50');
    expect(costLabel(null)).toBe(COST_BAR.copy.notReported);
    expect(costLabel(null)).not.toContain('$');
  });

  it('is absent while the lab is off, and shows ledger tiles with the price source when on', async () => {
    useLabsStore.setState({ snapshot: { features: [lab('off')] }, load: 'ready' });
    const client = createFakeHost({ 'usage.costBar': () => ({ ...empty, chatUsd: 1.25, dayUsd: 2, chatTurns: 3, dayTurns: 4, chatUnpriced: 1, chatTokens: 1500 }) });
    const { unmount } = renderWithIdx(<CostBar sessionId="s1" />, { state: session as never, client });
    expect(screen.queryByTestId('cost-bar')).toBeNull();
    unmount();
    useLabsStore.setState({ snapshot: { features: [lab('on')] }, load: 'ready' });
    renderWithIdx(<CostBar sessionId="s1" />, { state: session as never, client });
    await waitFor(() => expect(screen.getByTestId('cost-chat')).toHaveTextContent('This chat $1.25'));
    expect(screen.getByTestId('cost-today')).toHaveTextContent('Today $2.00');
    expect(screen.getByTestId('cost-turns')).toHaveTextContent(/3/);
    expect(screen.getByTestId('cost-turns')).toHaveTextContent('1 turn reported no cost');
    expect(screen.getByTestId('cost-bar')).toHaveAttribute('title', expect.stringContaining(COST_BAR.priceSource));
    expect(screen.getByTestId('cost-bar').textContent).toContain(COST_BAR.copy.estimate);
  });

  it('shows Not reported, with no dollar, when the ledger has no CLI cost', async () => {
    useLabsStore.setState({ snapshot: { features: [lab('on')] }, load: 'ready' });
    renderWithIdx(<CostBar sessionId="s1" />, { state: session as never, client: createFakeHost({ 'usage.costBar': () => empty }) });
    await waitFor(() => expect(screen.getByTestId('cost-bar')).toBeTruthy());
    expect(screen.getByTestId('cost-bar').textContent).not.toContain('$');
    expect(screen.getByTestId('cost-chat')).toHaveTextContent('Not reported');
  });

  it('stays hidden for a project outside a Limited switch', async () => {
    useLabsStore.setState({ snapshot: { features: [lab('limited')] }, load: 'ready' });
    renderWithIdx(<CostBar sessionId="s1" />, { state: { sessions: { s1: { ...session.sessions.s1, projectId: 'other' } } } as never, client: createFakeHost({ 'usage.costBar': () => ({ ...empty, chatUsd: 9 }) }) });
    await new Promise((r) => setTimeout(r, 20));
    expect(screen.queryByTestId('cost-bar')).toBeNull();
  });
});
