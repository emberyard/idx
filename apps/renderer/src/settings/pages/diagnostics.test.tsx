import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createFakeHost } from '../../test/fakeHost';
import { renderWithIdx } from '../../test/render';
import { ApprovalsLog } from '../ApprovalSettings';
import { HostSettingsProvider } from '../row';

const entry = (id: string, ruleId: string) => ({ id, ts: 1, sessionId: 's', tool: 'Bash', summary: `run ${id}`, level: 'caution' as const, ruleId, reason: 'because', outcome: 'asked' as const });

describe('Diagnostics ▸ Approvals log (IDX-1165)', () => {
  it('approvalAlwaysAsk is one wrapper with one item per entry; the button writes approvals.alwaysAsk as before', async () => {
    const asked: string[] = [];
    const h = createFakeHost({
      'approvals.log': () => ({ entries: [entry('a', 'r-one'), entry('b', 'r-two')], alwaysAsk: [...asked] }),
      'approvals.alwaysAsk': (p) => { asked.push(p.ruleId); return { alwaysAsk: [...asked] } as never; },
    });
    const { user } = renderWithIdx(<HostSettingsProvider><ApprovalsLog /></HostSettingsProvider>, { client: h });
    await screen.findByText('run a');
    expect(document.querySelectorAll('[data-setting-key="approvalAlwaysAsk"]')).toHaveLength(1);
    expect(document.querySelectorAll('[data-setting-key="approvalAlwaysAsk"] [data-setting-item]')).toHaveLength(2);
    await user.click(screen.getAllByRole('button', { name: 'Always ask for this kind' })[0]!);
    await waitFor(() => { expect(h.calls.find((c) => c.method === 'approvals.alwaysAsk')?.params).toEqual({ ruleId: 'r-one', on: true }); });
  });

  it('with no entries the key is still there, once, with the empty line', async () => {
    renderWithIdx(<HostSettingsProvider><ApprovalsLog /></HostSettingsProvider>, { client: createFakeHost({ 'approvals.log': () => ({ entries: [], alwaysAsk: [] }) }) });
    await waitFor(() => { expect(document.querySelectorAll('[data-setting-key="approvalAlwaysAsk"]')).toHaveLength(1); });
    expect(document.querySelectorAll('[data-setting-item]')).toHaveLength(0);
  });
});
