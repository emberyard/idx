import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ACCOUNT_CAPABILITIES, ACCOUNT_KINDS, ACCOUNT_KIND_INFO, ACCOUNT_WIZARD, CAPABILITY_IDS } from '#config';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { choiceOfKind, compareBilling, compareCell, signInText } from './AddAccountWizard';

function setup() {
  const accounts = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })];
  const client = createFakeHost({
    'profile.list': () => accounts,
    'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never,
    'account.retiredFolders': (() => []) as never,
    'account.create': ((p: { label: string; kind: never }) => makeProfile({ id: 'new', label: p.label, kind: p.kind })) as never,
  } as never);
  const view = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1', profiles: accounts } });
  return { ...view, client };
}

describe('IDX-284 wizard data', () => {
  it('every addable kind belongs to exactly one choice, and every choice kind is addable', () => {
    const inChoices = ACCOUNT_WIZARD.choices.flatMap((c) => [...c.kinds, ...(c.via ?? [])]);
    expect(new Set(inChoices).size).toBe(inChoices.length);
    // Kinds the wizard does not list would be impossible to add: this fails if a new kind is made addable without a choice.
    expect([...inChoices].sort()).toEqual(ACCOUNT_KINDS.filter((k) => ACCOUNT_KIND_INFO[k].addable).sort());
  });
  it('the six choices are the ones the design names', () => {
    expect(ACCOUNT_WIZARD.choices.map((c) => c.title)).toEqual(['Claude subscription', 'Claude API key', 'Gemini API key', 'Gemini Google sign-in', 'Cloud or enterprise', 'Antigravity']);
  });
  it('browser sign-ins are exactly the ones that run the CLI login; keys never open a browser', () => {
    for (const c of ACCOUNT_WIZARD.choices) {
      const loginKinds = c.kinds.filter((k) => ACCOUNT_KIND_INFO[k].signIn);
      if (c.signIn === 'browser') expect(loginKinds.length).toBe(c.kinds.length);
      if (c.signIn === 'none') expect(loginKinds).toEqual([]);
    }
    expect(signInText(choiceOfKind('claude-api-key'))).toBe('No browser');
    expect(signInText(choiceOfKind('claude-subscription'))).toBe('Opens your browser');
  });
  it('the comparison reads the capability table and shows Depends where the cloud kinds disagree', () => {
    for (const id of CAPABILITY_IDS) {
      expect(compareCell(choiceOfKind('claude-subscription'), id).state).toBe(ACCOUNT_CAPABILITIES['claude-subscription'].capabilities[id].state);
    }
    expect(compareCell(choiceOfKind('claude-bedrock'), 'fastMode').state).toBe('no'); // the cloud kinds agree; the gateway's unknown does not decide
    expect(compareCell(choiceOfKind('claude-bedrock'), 'webSearch').state).toBe('varies'); // Bedrock no, Vertex yes
    expect(compareBilling(choiceOfKind('claude-api-key'))).toBe('Pay per token');
    expect(compareBilling(choiceOfKind('claude-subscription'))).toBe('Flat plan');
  });
});

describe('IDX-284 Add account wizard on screen', () => {
  it('shows the six choices; picking one changes the form, the sign-in sentence and the billing note', async () => {
    const { user, client } = setup();
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    const form = await screen.findByRole('form', { name: 'Add an account' });
    const group = within(form).getByRole('radiogroup', { name: 'What kind of account?' });
    expect(within(group).getAllByRole('radio')).toHaveLength(6);
    expect(within(form).getByTestId('wizard-signin')).toHaveTextContent('opens your browser');
    await user.click(within(group).getByRole('radio', { name: /^Claude API key/ }));
    expect(within(form).getByTestId('wizard-signin')).toHaveTextContent('Nothing opens in your browser');
    expect(within(form).getByLabelText('Console API key')).toBeInTheDocument();
    expect(within(form).getByText(/Never picked on its own/)).toBeInTheDocument();
    await user.click(within(group).getByRole('radio', { name: /^Antigravity/ }));
    expect(within(form).getByTestId('wizard-warn')).toHaveTextContent('Terminal only on personal plans');
    await user.click(within(form).getByRole('button', { name: 'Add' }));
    expect(client.calls.find((c) => c.method === 'account.create')?.params).toMatchObject({ kind: 'antigravity-google' });
  });
  it('Cloud or enterprise asks which one, and Compare lists every capability for all six', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    const form = await screen.findByRole('form', { name: 'Add an account' });
    await user.click(within(form).getByRole('radio', { name: /^Cloud or enterprise/ }));
    expect(within(form).getByRole('radio', { name: 'Claude via Amazon Bedrock' })).toBeInTheDocument();
    await user.click(within(form).getByRole('radio', { name: 'Claude via Amazon Bedrock' }));
    expect(within(form).getByLabelText('AWS profile')).toBeInTheDocument();
    await user.click(within(form).getByRole('button', { name: 'Compare what each can do' }));
    const table = within(form).getByTestId('wizard-compare');
    expect(within(table).getAllByRole('columnheader')).toHaveLength(7);
    expect(table.querySelectorAll('tr[data-capability]')).toHaveLength(CAPABILITY_IDS.length);
  });
  it('Gemini Google sign-in says plainly that free, AI Pro and AI Ultra accounts moved to Antigravity', async () => {
    const { user } = setup();
    await user.click(await screen.findByRole('button', { name: 'Add account' }));
    const form = await screen.findByRole('form', { name: 'Add an account' });
    await user.click(within(form).getByRole('radio', { name: /^Gemini Google sign-in/ }));
    expect(within(form).getByTestId('wizard-warn')).toHaveTextContent('18 Jun 2026');
  });
});
