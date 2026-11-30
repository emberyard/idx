import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { ApprovalRows, BypassLog } from './ApprovalSettings';
import { BypassKinds } from './BypassKinds';
import { EmailRows } from './EmailRows';
const BypassHeldList = () => <><BypassKinds /><EmailRows /></>;

describe('ticket 916: Bypass kinds in Settings (Run and tell me by default, Ask me first per kind, Reset)', () => {
  it('the old switches are gone from the approval rows', async () => {
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0 }) } as never);
    renderWithIdx(<ApprovalRows />, { client });
    await screen.findAllByRole('switch');
    expect(screen.queryByRole('switch', { name: /Ask before:/ })).toBeNull();
    expect(screen.queryByRole('switch', { name: /secret off this Mac/ })).toBeNull();
  });

  it('every kind is Run and tell me by default, in 3 groups; Ask me first saves that kind; Reset all asks first, names the change, then restores Run and tell me', async () => {
    let stored: Record<string, unknown> = { sandboxCleanupDays: 0 };
    const sets: Array<Record<string, unknown>> = [];
    const client = createFakeHost({ 'settings.get': () => stored, 'settings.set': (p: Record<string, unknown>) => { sets.push(p); stored = { ...stored, ...p }; return stored; } } as never);
    const { user } = renderWithIdx(<BypassHeldList />, { client });
    const group = (k: keyof typeof BYPASS_HELD.categories) => screen.findByRole('radiogroup', { name: BYPASS_HELD.copy.choiceLabel(BYPASS_HELD.categories[k].label) });
    for (const k of BYPASS_HELD.rowOrder) expect(within(await group(k)).getByRole('radio', { name: BYPASS_HELD.copy.notifyChoice })).toHaveAttribute('aria-checked', 'true');
    expect(document.querySelectorAll('[data-bypass-group]')).toHaveLength(3);
    expect(document.querySelectorAll('[data-held-category]')).toHaveLength(12); // IDX-1406: + Touch IDX’s own data
    expect(document.querySelectorAll('[data-setting-key=approvalBypassHeld]')).toHaveLength(1);
    expect([...document.querySelectorAll('[data-bypass-group]')].map((g) => g.querySelectorAll('[data-held-category]').length)).toEqual([3, 3, 6]);
    await user.click(within(await group('publish')).getByRole('radio', { name: BYPASS_HELD.copy.holdChoice }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: ['publish'] }));
    await user.click(within(await group('spend')).getByRole('radio', { name: BYPASS_HELD.copy.holdChoice }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: ['publish', 'spend'] }));
    // a row that differs shows the dot; its Run and tell me choice is the way back
    const publishRow = (await group('publish')).closest('[data-held-category]') as HTMLElement;
    expect(publishRow.querySelector('[data-changed-dot]')).not.toBeNull();
    await user.click(within(publishRow).getByRole('radio', { name: BYPASS_HELD.copy.notifyChoice }));
    await waitFor(() => expect(sets.at(-1)).toEqual({ approvalBypassHeld: ['spend'] }));
    // Reset all makes Bypass hold less: it asks first and nothing is written until the confirm
    const before = sets.length;
    await user.click(await screen.findByRole('button', { name: `${BYPASS_HELD.copy.section}: more` }));
    await user.click(await screen.findByRole('menuitem', { name: BYPASS_HELD.copy.resetAll }));
    expect(await screen.findByText(BYPASS_HELD.copy.resetAllBody(1))).toBeInTheDocument();
    expect(sets).toHaveLength(before);
    await user.click(await screen.findByTestId('bypass-reset-all-confirm'));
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
