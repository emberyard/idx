import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
function setup(accounts: ReturnType<typeof makeProfile>[]) {
  const client = createFakeHost({
    'profile.list': () => accounts,
    'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never,
    'account.retiredFolders': (() => []) as never,
  } as never);
  return renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1', profiles: accounts } });
}
const rowOf = async (label: string) => (await screen.findByText(label, { selector: '[data-testid=account-name]' })).closest('[data-account]') as HTMLElement;

describe('ticket 290 accounts from before the name guard', () => {
  it('two accounts with the same name each say so once, with a Rename that starts the rename; a unique name says nothing', async () => {
    const a = makeProfile({ id: 'a', label: 'Work', kind: 'claude-subscription' });
    const b = makeProfile({ id: 'b', label: 'work', kind: 'claude-subscription' });
    const c = makeProfile({ id: 'c', label: 'Solo', kind: 'claude-subscription' });
    const { user } = setup([personal, a, b, c]);
    const rowA = await rowOf('Work');
    expect(within(rowA).getByTestId('account-duplicate-name')).toHaveTextContent('Another account is also called "work". Rename one so chats can tell them apart.');
    expect(within(await rowOf('work')).getByTestId('account-duplicate-name')).toBeInTheDocument();
    expect(within(await rowOf('Solo')).queryByTestId('account-duplicate-name')).toBeNull();
    await user.click(within(rowA).getByRole('button', { name: 'Rename Work (same name)' }));
    expect(within(rowA).getByRole('textbox', { name: 'Rename Work' })).toBeInTheDocument();
    expect(within(rowA).queryByTestId('account-duplicate-name')).toBeNull(); // the prompt steps aside while renaming
  });

  it('IDX-1807.4: the rename field is the kit InlineEdit as it is, with no restyling classes', async () => {
    const a = makeProfile({ id: 'a', label: 'Work', kind: 'claude-subscription' });
    const b = makeProfile({ id: 'b', label: 'work', kind: 'claude-subscription' });
    const { user } = setup([personal, a, b]);
    const rowA = await rowOf('Work');
    await user.click(within(rowA).getByRole('button', { name: 'Rename Work (same name)' }));
    const field = within(rowA).getByTestId('inline-edit');
    const classes = field.className.split(/\s+/);
    for (const bad of ['bg-muted', 'rounded-sm', 'px-1', 'flex-1', 'text-sm']) expect(classes).not.toContain(bad);
  });
});
