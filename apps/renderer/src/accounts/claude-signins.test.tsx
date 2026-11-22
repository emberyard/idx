import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CLAUDE_SIGNINS } from '#config';
import type { ClaudeSignInCandidate, FolderValidation } from '../host/rpc';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ClaudeSignInsFirstRun, nameFromPath, shortPath } from './ClaudeSignInsOnMac';

/** IDX-1340: Add account › Claude subscription › "Use a sign-in already on this Mac". */
const S = CLAUDE_SIGNINS.copy;
const FOUND: ClaudeSignInCandidate[] = [
  { path: '/h/.claude-work', name: 'work', kind: 'slot' },
  { path: '/h/.claude-team', name: 'team', kind: 'config' },
  { path: '/h/.claude-old', name: 'old', kind: 'slot', usedBy: 'Old' },
];
const SLOT_OK: FolderValidation = { path: '/h/.claude-side', ok: true, checks: [{ id: 'exists', state: 'ok', text: S.exists }, { id: 'looks', state: 'ok', text: S.empty }, { id: 'free', state: 'ok', text: S.free }] };
const SLOT_BAD: FolderValidation = { path: '/h/.claude', ok: false, checks: [{ id: 'exists', state: 'ok', text: S.exists }, { id: 'free', state: 'block', text: S.isDefault }] };

function setup(found = FOUND) {
  const accounts = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
  const client = createFakeHost({
    'profile.list': () => accounts,
    'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never,
    'account.retiredFolders': (() => []) as never,
    'account.claudeSignIns': (() => found) as never,
    'account.validateSlot': ((p: { path: string }) => (p.path.includes('side') ? SLOT_OK : SLOT_BAD)) as never,
    'account.create': ((p: { label: string; kind: string }) => makeProfile({ id: 'new', label: p.label, kind: p.kind as never })) as never,
  } as never);
  const view = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1', profiles: accounts } });
  return { ...view, client };
}
const openOnMac = async (user: ReturnType<typeof setup>['user']) => {
  await user.click(await screen.findByRole('button', { name: 'Add account' }));
  const form = await screen.findByRole('form', { name: 'Add an account' });
  return form;
};

describe('IDX-1340 Use a sign-in already on this Mac', () => {
  it('nothing is looked for until the person picks the choice; then each folder shows by its path only', async () => {
    const { user, client } = setup();
    const form = await openOnMac(user);
    expect(client.calls.some((c) => c.method === 'account.claudeSignIns')).toBe(false);
    await user.click(within(form).getByRole('radio', { name: S.sources.onMac }));
    const list = await within(form).findByRole('listbox', { name: S.heading });
    expect(client.calls.filter((c) => c.method === 'account.claudeSignIns')).toHaveLength(1);
    expect(within(list).getByText('~/.claude-work')).toBeInTheDocument();
    expect(within(list).getAllByText(S.slot)).toHaveLength(1);
    expect(within(list).getByText(S.added('Old')).closest('[role=option]')).toHaveAttribute('aria-disabled', 'true');
    expect(within(list).getByText(S.added('Old'))).toBeInTheDocument();
    expect(within(form).getByRole('button', { name: 'Add' })).toBeDisabled();
  });

  it('picking a slot prefills the label from the folder name, says the folder is shared, and adds a claude-keychain account', async () => {
    const { user, client } = setup();
    const form = await openOnMac(user);
    await user.click(within(form).getByRole('radio', { name: S.sources.onMac }));
    await user.click(await within(form).findByText('~/.claude-work'));
    expect(within(form).getByLabelText('Account name')).toHaveValue('work');
    expect(within(form).getByTestId('add-account-details')).toHaveTextContent(S.detailsSlot);
    expect(within(form).queryAllByText(/shares your Claude folder/)).toHaveLength(1); // said once
    expect(within(form).queryByText(/CLAUDE_SECURESTORAGE_CONFIG_DIR/)).toBeNull(); // behind the disclosure, closed
    await user.click(within(form).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'account.create')?.params).toEqual({ kind: 'claude-keychain', label: 'work', config: { secureStorageDir: '/h/.claude-work' } }));
    // The usual Check runs on the new account.
    await waitFor(() => expect(client.calls.some((c) => c.method === 'account.status' && (c.params as { id: string }).id === 'new')).toBe(true));
  });

  it('a found Claude folder of its own is added as an existing folder, not a slot', async () => {
    const { user, client } = setup();
    const form = await openOnMac(user);
    await user.click(within(form).getByRole('radio', { name: S.sources.onMac }));
    await user.click(await within(form).findByText('~/.claude-team'));
    expect(within(form).getByTestId('add-account-details')).toHaveTextContent(S.detailsConfig);
    await user.click(within(form).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'account.create')?.params).toEqual({ kind: 'claude-subscription', label: 'team', config: { configDir: '/h/.claude-team' } }));
  });

  it('a typed slot folder is checked by the host; a block keeps Add off, a pass picks it', async () => {
    const { user, client } = setup([]);
    const form = await openOnMac(user);
    await user.click(within(form).getByRole('radio', { name: S.sources.onMac }));
    expect(await within(form).findByTestId('claude-signins-none')).toHaveTextContent(S.none);
    const field = within(form).getByLabelText(S.typeLabel);
    await user.type(field, '~/.claude');
    await waitFor(() => expect(within(form).getByText(S.isDefault).closest('li')).toHaveAttribute('data-state', 'block'));
    expect(within(form).getByRole('button', { name: 'Add' })).toBeDisabled();
    await user.clear(field);
    await user.type(field, '~/.claude-side');
    await waitFor(() => expect(within(form).getByLabelText('Account name')).toHaveValue('side'));
    await user.click(within(form).getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(client.calls.find((c) => c.method === 'account.create')?.params).toMatchObject({ kind: 'claude-keychain', config: { secureStorageDir: '/h/.claude-side' } }));
    expect(client.calls.filter((c) => c.method === 'account.validateSlot').every((c) => typeof (c.params as { path: string }).path === 'string')).toBe(true);
  });

  it('names and short paths', () => {
    expect(nameFromPath('/Users/x/.claude-work/')).toBe('work');
    expect(shortPath('/Users/x/.claude-work', '/Users/x')).toBe('~/.claude-work');
  });

  it('first-run shows the offer only when an unused sign-in exists, and one press adds it and checks it', async () => {
    const used = createFakeHost({ 'account.claudeSignIns': (() => [FOUND[2]]) as never } as never);
    const a = renderWithIdx(<ClaudeSignInsFirstRun enabled />, { client: used });
    await waitFor(() => expect(used.calls.some((c) => c.method === 'account.claudeSignIns')).toBe(true));
    expect(a.container.querySelector('[data-first-run-signins]')).toBeNull();
    a.unmount();
    const client = createFakeHost({
      'account.claudeSignIns': (() => FOUND) as never,
      'account.create': ((p: { label: string; kind: string }) => makeProfile({ id: 'new', label: p.label, kind: p.kind as never })) as never,
      'account.status': ((p: { id: string }) => ({ id: p.id, state: 'not-signed-in', checkedAt: 1 })) as never,
      'profile.list': (() => []) as never,
    } as never);
    const v = renderWithIdx(<ClaudeSignInsFirstRun enabled />, { client });
    await v.user.click(await screen.findByRole('button', { name: S.addAs('work') }));
    await waitFor(() => expect(screen.getByText(S.notSignedIn)).toBeInTheDocument());
    expect(client.calls.find((c) => c.method === 'account.create')?.params).toEqual({ kind: 'claude-keychain', label: 'work', config: { secureStorageDir: '/h/.claude-work' } });
    expect(screen.queryByText('~/.claude-old')).toBeNull();
  });
});
