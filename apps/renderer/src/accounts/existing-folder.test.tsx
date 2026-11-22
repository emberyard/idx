import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, type Mock } from 'vitest';
import { ACCOUNTS, CLAUDE_SIGNINS } from '#config';
import type { FolderValidation } from '../host/rpc';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';

const V = ACCOUNTS.validate.copy;
const OK: FolderValidation = { path: '/h/.claude-work', ok: true, checks: [
  { id: 'exists', state: 'ok', text: V.exists }, { id: 'looks', state: 'ok', text: V.looksClaude }, { id: 'free', state: 'ok', text: `${V.notDefault} ${V.free}` },
] };
const BLOCKED: FolderValidation = { path: '/h/.claude', ok: false, checks: [
  { id: 'exists', state: 'ok', text: V.exists }, { id: 'free', state: 'block', text: ACCOUNTS.copy.duplicateFolder('Personal') },
] };

function setup(validate: (p: { path: string }) => FolderValidation, accounts = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })]) {
  const client = createFakeHost({
    'profile.list': () => accounts,
    'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never,
    'account.retiredFolders': (() => []) as never,
    'account.validateFolder': validate as never,
    'account.create': ((p: { label: string }) => makeProfile({ id: 'new', label: p.label, kind: 'claude-subscription' })) as never,
  } as never);
  const view = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1', profiles: accounts } });
  return { ...view, client };
}
const openExisting = async (user: ReturnType<typeof setup>['user']) => {
  await user.click(await screen.findByRole('button', { name: 'Add account' }));
  const form = await screen.findByRole('form', { name: 'Add an account' });
  await user.click(within(form).getByRole('radio', { name: CLAUDE_SIGNINS.copy.sources.existing }));
  return form;
};

describe('ticket 281 Use an existing folder', () => {
  it('a new account has no free-text folder field and no Keychain-slot field; "Use an existing folder" is a choice next to the default', async () => {
    const { user } = setup(() => OK);
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    const form = await screen.findByRole('form', { name: 'Add an account' });
    expect(within(form).getByRole('radio', { name: /New sign-in/ })).toHaveAttribute('aria-checked', 'true');
    expect(within(form).queryByLabelText(/Keychain slot/)).toBeNull();
    expect(within(form).queryByLabelText(/Use an existing Claude Code config folder/)).toBeNull();
    expect(within(form).queryByTestId('existing-folder')).toBeNull();
  });

  it('the checks table shows each result; Add stays disabled until nothing blocks; a block names who uses the folder', async () => {
    const { user, client } = setup((p) => (p.path.includes('claude-work') ? OK : BLOCKED));
    const form = await openExisting(user);
    const add = within(form).getByRole('button', { name: 'Add' });
    expect(add).toBeDisabled();
    await user.type(within(form).getByLabelText(V.pasteLabel), '/h/.claude');
    const table = await within(form).findByTestId('folder-checks');
    await waitFor(() => expect(within(table).getByText(/already used by "Personal"/)).toBeInTheDocument());
    expect(within(table).getByText(/already used by "Personal"/).closest('li')).toHaveAttribute('data-state', 'block');
    expect(add).toBeDisabled();
    await user.clear(within(form).getByLabelText(V.pasteLabel));
    await user.type(within(form).getByLabelText(V.pasteLabel), '/h/.claude-work');
    await waitFor(() => expect(within(form).getByText(V.looksClaude)).toBeInTheDocument());
    expect(within(form).getByText(V.adopted)).toBeInTheDocument();
    await waitFor(() => expect(add).toBeEnabled());
    await user.click(add);
    await waitFor(() => expect(client.calls.find((c) => c.method === 'account.create')?.params).toMatchObject({ kind: 'claude-subscription', config: { configDir: '/h/.claude-work' } }));
    expect(client.calls.find((c) => c.method === 'account.create')?.params).not.toHaveProperty('sharing');
  });

  it('Choose folder… uses the native picker and fills the field; cancel changes nothing', async () => {
    const { user } = setup(() => OK);
    const form = await openExisting(user);
    (pm().pickFolder as unknown as Mock).mockResolvedValueOnce(null);
    await user.click(within(form).getByRole('button', { name: V.pick }));
    expect(within(form).getByLabelText(V.pasteLabel)).toHaveValue('');
    (pm().pickFolder as unknown as Mock).mockResolvedValueOnce('/h/.claude-work');
    await user.click(within(form).getByRole('button', { name: V.pick }));
    await waitFor(() => expect(within(form).getByLabelText(V.pasteLabel)).toHaveValue('/h/.claude-work'));
    expect(pm().pickFolder).toHaveBeenCalledWith(expect.objectContaining({ title: V.pickTitle }));
  });

  it('an existing account that has the older Keychain slot setting still shows it, under Advanced, with the plain note', async () => {
    const legacy = makeProfile({ id: 'old', label: 'Old', kind: 'claude-subscription', folder: '/h/.claude-old', folderOrigin: 'adopted', config: { configDir: '/h/.claude-old', secureStorageDir: '/h/.claude-o4v' } });
    const { user } = setup(() => OK, [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }), legacy]);
    await user.click(await screen.findByRole('button', { name: 'Old: more' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Edit…' }));
    expect(await screen.findByLabelText('Keychain slot (older setting)')).toHaveValue('/h/.claude-o4v');
  });
});
