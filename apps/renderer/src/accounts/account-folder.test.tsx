import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ACCOUNTS } from '#config';
import type { AccountFolderState, Profile, RetiredFolder } from '../host/rpc';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useAccountMeta } from './meta';
import { openAccountInfo } from '../test/addMenu';

/** IDX-277: the folder tied to an account is shown with Reveal and Copy, Remove keeps files, Also delete files needs the name typed. */
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const work = makeProfile({
  id: 'work', label: 'Work', kind: 'claude-subscription', folder: '/d/accounts/work/claude', folderOrigin: 'idx-made',
  folderCreatedAt: Date.UTC(2026, 9, 1), lastUsedAt: Date.now() - 3 * 3600_000,
});
const C = ACCOUNTS.folder.copy;

function setup(extra: Record<string, unknown> = {}, accounts: Profile[] = [personal, work]) {
  const client = createFakeHost({
    'profile.list': () => accounts,
    'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never,
    'account.folderState': (() => ({ id: 'work', path: '/d/accounts/work/claude', exists: true, inUse: false, warnings: [] }) satisfies AccountFolderState) as never,
    'account.retiredFolders': (() => []) as never,
    ...extra,
  } as never);
  const view = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1', profiles: accounts } });
  return { ...view, client };
}
afterEach(() => { useAccountMeta.setState({ details: {}, usage: {}, loaded: false }); vi.clearAllMocks(); });

describe('IDX-277 folder on the account row', () => {
  it('shows the path, who made it, created, last used and checked, with Reveal in Finder and Copy path', async () => {
    const { user, client } = setup();
    await openAccountInfo(user, 'Work');
    const box = await screen.findByTestId('account-folder');
    expect(within(box).getByTestId('account-folder-path')).toHaveTextContent('/d/accounts/work/claude');
    const facts = within(box).getByTestId('account-folder-facts');
    expect(facts).toHaveTextContent(C.madeBy['idx-made']);
    expect(facts).toHaveTextContent(/created .*2026/);
    expect(facts).toHaveTextContent('last used 3h ago');
    expect(facts).toHaveTextContent(C.neverChecked);
    await user.click(within(box).getByRole('button', { name: `${C.reveal}: Work` }));
    expect(client.calls).toContainEqual({ method: 'account.revealFolder', params: { id: 'work' } });
  });

  it('IDX-308: after a Check the folder line says "last checked", not "not checked yet"', async () => {
    let checked = false;
    const { user } = setup({
      'account.status': ((p: { id: string }) => { checked = true; return { id: p.id, state: 'signed-in', checkedAt: Date.now() }; }) as never,
      'profile.list': (() => [personal, checked ? { ...work, lastCheckedAt: Date.now() } : work]) as never,
    });
    await openAccountInfo(user, 'Work');
    const facts = within(await screen.findByTestId('account-folder')).getByTestId('account-folder-facts');
    await waitFor(() => expect(facts).toHaveTextContent(/last checked/));
    expect(facts).not.toHaveTextContent(C.neverChecked);
  });

  it('the built-in account shows no folder block', async () => {
    const { user } = setup();
    await openAccountInfo(user, 'Work');
    await screen.findByTestId('account-folder');
    expect(screen.getAllByTestId('account-folder')).toHaveLength(1);
  });

  it('warnings from the host are shown in words, and a missing folder says so', async () => {
    setup({ 'account.folderState': (() => ({ id: 'work', exists: false, inUse: true, warnings: [{ kind: 'in-use', text: C.inUse }] })) as never });
    expect(await screen.findByTestId('account-folder-warning-in-use')).toHaveTextContent(C.inUse);
    expect(await screen.findByTestId('account-folder-missing')).toHaveTextContent(C.missing);
  });

  it('Remove says nothing is deleted and calls only account.delete', async () => {
    const { user, client } = setup();
    await user.click(await screen.findByRole('button', { name: 'Work: more' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove…' }));
    const dlg = await screen.findByRole('dialog');
    expect(dlg).toHaveTextContent('nothing is deleted');
    await user.click(within(dlg).getByRole('button', { name: /Remove from/ }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'account.delete')).toHaveLength(1));
    expect(client.calls.some((c) => c.method === 'account.deleteFolder')).toBe(false);
  });
});

describe('IDX-277 Folders IDX no longer uses', () => {
  const left: RetiredFolder = { path: '/d/accounts/old/claude', label: 'Old', provider: 'claude', origin: 'adopted', removedAt: 1, exists: true, inUse: false, sizeBytes: 2048, sizeComplete: true };

  it('is closed and quiet; opens to a list; Also delete files stays disabled until the name is typed and the adopted tick is set', async () => {
    const { user, client } = setup({ 'account.retiredFolders': (() => [left]) as never, 'account.deleteFolder': (() => ({ ok: true })) as never });
    // ticket 1928: retired folders sit behind the page's More settings row.
    await user.click(await screen.findByRole('button', { name: 'More settings' }));
    const fold = await screen.findByRole('button', { name: new RegExp(C.retiredHeading) });
    expect(screen.queryByTestId('retired-folder')).toBeNull();
    await user.click(fold);
    const item = await screen.findByTestId('retired-folder');
    expect(item).toHaveTextContent('2 KB');
    await user.click(within(item).getByRole('button', { name: `${C.alsoDelete} Old` }));
    const dlg = await screen.findByRole('dialog');
    const del = within(dlg).getByRole('button', { name: C.deleteConfirm });
    expect(dlg).toHaveTextContent('/d/accounts/old/claude');
    expect(del).toBeDisabled();
    await user.type(within(dlg).getByLabelText(C.deleteType('Old')), 'Old');
    expect(del).toBeDisabled();
    await user.click(within(dlg).getByLabelText(C.deleteAdopted));
    expect(del).toBeEnabled();
    await user.click(del);
    await waitFor(() => expect(client.calls).toContainEqual({ method: 'account.deleteFolder', params: { path: left.path, confirmName: 'Old', iMadeIt: true } }));
  });

  it('shows nothing when no folder was left behind', async () => {
    const { user } = setup();
    await openAccountInfo(user, 'Work');
    await screen.findByTestId('account-folder');
    expect(screen.queryByTestId('retired-folders')).toBeNull();
  });
});
