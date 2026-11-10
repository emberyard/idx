import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ApprovalRows, BypassLog } from './ApprovalSettings';
import { BypassKinds } from './BypassKinds';
import { EmailRows } from './EmailRows';
const BypassHeldList = () => <><BypassKinds /><EmailRows /></>;

describe('ticket 916: Bypass kinds in Settings (Tell me by default, Hold and ask per kind, Reset)', () => {
  it('the old switches are gone from the approval rows', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0 }) } as never);
    renderWithIdx(<ApprovalRows />, { client });
    await screen.findAllByRole('button');
    expect(screen.queryByRole('switch', { name: /Ask before:/ })).toBeNull();
    expect(screen.queryByRole('switch', { name: /secret off this Mac/ })).toBeNull();
  });

  it('every kind is Tell me by default; Hold and ask saves that kind; Reset on the row and Reset all restore Tell me', async () => {
    let stored: Record<string, unknown> = { sandboxCleanupDays: 0 };
    const sets: Array<Record<string, unknown>> = [];
    const client = createFakeHost({ 'settings.get': () => stored, 'settings.set': (p: Record<string, unknown>) => { sets.push(p); stored = { ...stored, ...p }; return stored; } } as never);
    const { user } = renderWithIdx(<BypassHeldList />, { client });
    const group = (k: keyof typeof BYPASS_HELD.categories) => screen.findByRole('radiogroup', { name: BYPASS_HELD.copy.choiceLabel(BYPASS_HELD.categories[k].label) });
    for (const k of BYPASS_HELD.rowOrder) expect(within(await group(k)).getByRole('radio', { name: BYPASS_HELD.copy.notifyChoice })).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('button', { name: BYPASS_HELD.copy.resetAll })).toBeNull();
    await user.click(within(await group('publish')).getByRole('radio', { name: BYPASS_HELD.copy.holdChoice }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: ['publish'] }));
    await user.click(within(await group('spend')).getByRole('radio', { name: BYPASS_HELD.copy.holdChoice }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: ['publish', 'spend'] }));
    const publishRow = (await group('publish')).closest('[data-held-category]') as HTMLElement;
    await user.click(within(publishRow).getByRole('button', { name: BYPASS_HELD.copy.resetRow }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: ['spend'] }));
    await user.click(await screen.findByRole('button', { name: BYPASS_HELD.copy.resetAll }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: [] }));
  });

  it('the email address saves only on Save', async () => {
    const sets: Array<Record<string, unknown>> = [];
    const client = createFakeHost({ 'settings.get': () => ({}), 'settings.set': (p: Record<string, unknown>) => { sets.push(p); return p; } } as never);
    const { user } = renderWithIdx(<BypassHeldList />, { client });
    await user.type(await screen.findByTestId('bypass-email'), 'me@example.com');
    expect(sets).toEqual([]);
    await user.click(screen.getAllByRole('button', { name: BYPASS_HELD.copy.emailSave })[0]!);
    await waitFor(() => expect(sets).toEqual([{ bypassNoticeEmail: 'me@example.com' }]));
  });

  it('Diagnostics ▸ What Bypass did lists each risky request with its kinds and how the person was told', async () => {
    const client = createFakeHost({ 'approvals.bypassLog': () => ({ entries: [{ id: 'a', ts: Date.now(), sessionId: 's', project: 'Proj', chat: 'Ship', tool: 'Bash', command: 'npm publish', kinds: ['publish'], reasons: ['npm publish: publishes a package'], told: ['phone', 'email'] }] }) } as never);
    renderWithIdx(<BypassLog />, { client });
    expect(await screen.findByText('Publish or deploy')).toBeInTheDocument();
    expect(screen.getByText('npm publish')).toBeInTheDocument();
    expect(screen.getByText(/Told you: phone, email/)).toBeInTheDocument();
  });
});
