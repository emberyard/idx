import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ApprovalRows } from './ApprovalSettings';

describe('ticket 838: Bypass held kinds in Settings', () => {
  it('a checklist of the kinds, all ticked by default; unticking one saves the rest; Reset restores the default', async () => {
    let stored: Record<string, unknown> = { sandboxCleanupDays: 0 };
    const sets: Array<Record<string, unknown>> = [];
    const client = createFakeHost({ 'settings.get': () => stored, 'settings.set': (p: Record<string, unknown>) => { sets.push(p); stored = { ...stored, ...p }; return stored; } } as never);
    const { user } = renderWithIdx(<ApprovalRows />, { client });
    const publish = await screen.findByRole('switch', { name: `Ask before: ${BYPASS_HELD.categories.publish.label}` });
    expect(publish).toBeChecked();
    expect(screen.queryByRole('switch', { name: /always be asked/i })).toBeNull();
    await user.click(publish);
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: BYPASS_HELD.defaultHeld.filter((c) => c !== 'publish') }));
    await waitFor(() => expect(screen.getByRole('switch', { name: `Ask before: ${BYPASS_HELD.categories.publish.label}` })).not.toBeChecked());
    await user.click(await screen.findByRole('button', { name: 'Reset' }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: [...BYPASS_HELD.defaultHeld] }));
  });
});
