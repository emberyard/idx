import { screen } from '@testing-library/react';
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

  it('does not sit above the composer, even when the ledger has dollars or only "Not reported"', () => {
    useLabsStore.setState({ snapshot: { features: [lab('on')] }, load: 'ready' });
    const client = createFakeHost({ 'usage.costBar': () => ({ ...empty, chatUsd: 1.25, dayUsd: 2, chatTurns: 3 }) });
    renderWithIdx(<CostBar sessionId="s1" />, { state: session as never, client });
    expect(screen.queryByTestId('cost-bar')).toBeNull();
    expect(screen.queryByText(/Not reported/)).toBeNull();
    expect(screen.queryByText(/Turns/)).toBeNull();
  });
});
