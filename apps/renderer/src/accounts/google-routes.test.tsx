import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { GOOGLE_ROUTES } from '#config';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { infoRows } from './info';
import { pickFromAdd } from '../test/addMenu';

const g = makeProfile({ id: 'g1', label: 'Acme Gemini', provider: 'gemini', kind: 'gemini-google', folder: '/d/accounts/g1/gemini-home', folderOrigin: 'idx-made' });
const licenced = makeProfile({ id: 'g2', label: 'Licenced', provider: 'gemini', kind: 'gemini-google', config: { codeAssistLicence: 'yes' } });
const key = makeProfile({ id: 'k1', label: 'Key', provider: 'gemini', kind: 'gemini-api-key' });
const rowsOf = (account: typeof g) => infoRows({ account, details: undefined, status: undefined, usage: undefined, info: undefined, now: 1, text: { status: undefined } });

function setup(accounts = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }), g, licenced, key]) {
  const client = createFakeHost({
    'profile.list': () => accounts,
    'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never,
    'account.retiredFolders': (() => []) as never,
  } as never);
  const view = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1', profiles: accounts } });
  return { ...view, client };
}

describe('IDX-285 Route in the account information', () => {
  it('a Gemini Google sign-in reads Route not confirmed with the 18 Jun 2026 reason; a noted licence reads Gemini CLI; a key reads Gemini CLI', () => {
    expect(rowsOf(g).find((r) => r.id === 'route')?.value).toMatch(/^Route not confirmed\. .*18 Jun 2026/);
    expect(rowsOf(licenced).find((r) => r.id === 'route')?.value).toMatch(/^Gemini CLI\. You noted a Code Assist licence/);
    expect(rowsOf(key).find((r) => r.id === 'route')?.value).toMatch(/^Gemini CLI\. Gemini CLI still serves paid API keys/);
    expect(rowsOf(makeProfile({ id: 'c', label: 'C', kind: 'claude-subscription' })).some((r) => r.id === 'route')).toBe(false);
  });
});

describe('IDX-285 Route on screen', () => {
  it('only the unconfirmed Google sign-in carries the Route not confirmed badge', async () => {
    setup();
    const rows = await screen.findAllByTestId('account-name');
    expect(rows.length).toBeGreaterThan(2);
    const acme = (await screen.findByText('Acme Gemini', { selector: '[data-testid=account-name]' })).closest('[data-account]') as HTMLElement;
    expect(within(acme).getByTestId('route-badge')).toHaveTextContent('Route not confirmed');
    const lic = (await screen.findByText('Licenced', { selector: '[data-testid=account-name]' })).closest('[data-account]') as HTMLElement;
    expect(within(lic).queryByTestId('route-badge')).toBeNull();
    const k = (await screen.findByText('Key', { selector: '[data-testid=account-name]' })).closest('[data-account]') as HTMLElement;
    expect(within(k).queryByTestId('route-badge')).toBeNull();
  });
  it('the Add form for a Gemini Google sign-in has the licence note, and ticking it is saved with the account', async () => {
    const { user, client } = setup([makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })]);
    await pickFromAdd(user, 'Add account');
    const form = await screen.findByRole('form', { name: 'Add an account' });
    await user.click(within(form).getByRole('radio', { name: /^Gemini Google sign-in/ }));
    await user.click(within(form).getByRole('checkbox', { name: GOOGLE_ROUTES.copy.licenceLabel }));
    await user.click(within(form).getByRole('button', { name: 'Add' }));
    expect(client.calls.find((c) => c.method === 'account.create')?.params).toMatchObject({ kind: 'gemini-google', config: { codeAssistLicence: 'yes' } });
  });
});
