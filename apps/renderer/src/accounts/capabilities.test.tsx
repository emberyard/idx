import { readFileSync, readdirSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';
import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ACCOUNTS, ACCOUNT_KINDS, CAPABILITY_COPY, CAPABILITY_IDS, type AccountKindId } from '#config';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { openGroup } from '../test/chatMenu';
import { SessionHeader } from '../chat/SessionHeader';
import { ContinueWithAccount } from './ContinueWithAccount';
import { capabilitiesOf, capabilityViews, switchLines, viewOf } from './capabilities';

const provider = (k: AccountKindId) => (k.startsWith('claude') ? 'claude' as const : 'gemini' as const);
const acct = (kind: AccountKindId, label: string = kind) => makeProfile({ id: kind, label, kind, provider: provider(kind) });

describe('IDX-278 what a cell means on screen', () => {
  it('no = greyed with the reason; unknown = enabled and "Not confirmed"; needs-check = enabled with a pointer to Check', () => {
    const phone = (k: AccountKindId) => capabilityViews(acct(k)).find((v) => v.id === 'phoneAccess')!;
    expect(phone('claude-api-key')).toMatchObject({ enabled: false, note: expect.stringContaining('Needs a subscription login') });
    expect(phone('claude-custom')).toMatchObject({ enabled: true, note: CAPABILITY_COPY.notConfirmed });
    expect(phone('claude-default')).toMatchObject({ enabled: true });
    expect(phone('claude-default').note).toBeTruthy();
    expect(phone('claude-subscription')).toMatchObject({ enabled: true, note: undefined });
    expect(viewOf('fastMode', { state: 'needs-check', src: 'S3' }).note).toBe(CAPABILITY_COPY.needsCheck);
  });

  it('every kind yields a view for every capability', () => {
    for (const k of ACCOUNT_KINDS) expect(capabilityViews(acct(k)).map((v) => v.id)).toEqual([...CAPABILITY_IDS]);
  });
});

describe('IDX-278 per-chat switch warning lines', () => {
  it('subscription to API key: billing changes, phone/connectors/routines go away, history shared, slower first reply', () => {
    const lines = switchLines(acct('claude-subscription'), acct('claude-api-key'));
    expect(lines[0]).toBe('Billing changes: Flat plan becomes Pay per token.');
    expect(lines[1]).toBe('These stop working here: Phone access, claude.ai connectors, Routines.');
    expect(lines).toContain(CAPABILITY_COPY.switch.history);
    expect(lines).toContain(CAPABILITY_COPY.switch.slower);
  });
  it('same billing and nothing lost says so; an unknown cell is never claimed as lost', () => {
    expect(switchLines(acct('claude-subscription'), acct('claude-subscription', 'other'))[0]).toBe(CAPABILITY_COPY.switch.noFeatures);
    expect(switchLines(acct('claude-subscription'), acct('claude-custom'))[0]).toBe('Billing changes: Flat plan becomes Billing depends on the setup.');
    expect(switchLines(acct('claude-subscription'), acct('claude-custom')).join(' ')).not.toContain('stop working');
  });
});

describe('IDX-288 the switch warning also says limits differ and where the history lives', () => {
  it('names both accounts for the limits line; history stays shared for IDX-made and default folders', () => {
    const lines = switchLines(acct('claude-subscription', 'Main'), acct('claude-subscription', 'Work'));
    expect(lines).toContain("Limits differ: from now on this chat counts against Work's limits, not Main's.");
    expect(lines).toContain(CAPABILITY_COPY.switch.history);
  });
  it('a folder the person brought keeps its own history: the warning says the other account may not continue it', () => {
    const adopted = { ...acct('claude-subscription', 'Brought'), folderOrigin: 'adopted' as const };
    const lines = switchLines(acct('claude-subscription', 'Main'), adopted);
    expect(lines).not.toContain(CAPABILITY_COPY.switch.history);
    expect(lines.join(' ')).toMatch(/Main and Brought do not share, so Brought may not be able to continue this conversation/);
  });
});

describe('IDX-278 the account row adapts (fake accounts per kind)', () => {
  const kinds: AccountKindId[] = ['claude-subscription', 'claude-api-key', 'claude-bedrock', 'claude-vertex', 'claude-custom', 'gemini-api-key', 'gemini-google'];
  it.each(kinds)('%s: fold lists the five features with the right state; usage area follows the style', async (kind) => {
    const accounts = [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' }), acct(kind, `Acct ${kind}`)];
    const client = createFakeHost({ 'profile.list': () => accounts, 'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: 1 })) as never });
    const { user } = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1', profiles: accounts } });
    const row = (await screen.findByText(`Acct ${kind}`, { selector: '[data-testid="account-name"]' })).closest('[data-account]') as HTMLElement;
    await user.click(within(row).getByRole('button', { name: `${CAPABILITY_COPY.heading}: Acct ${kind}` }));
    const items = within(row).getByTestId('capability-fold').querySelectorAll('[data-capability]');
    expect(items).toHaveLength(CAPABILITY_IDS.length);
    const phone = row.querySelector('[data-capability="phoneAccess"]') as HTMLElement;
    const want = capabilityViews(acct(kind)).find((v) => v.id === 'phoneAccess')!;
    expect(phone.getAttribute('data-state')).toBe(want.cell.state);
    expect(phone.getAttribute('aria-disabled')).toBe(String(!want.enabled));
    if (want.note) expect(phone).toHaveTextContent(want.note);
    const style = row.querySelector('[data-testid="usage-style-note"]');
    if (kind === 'claude-subscription') expect(style).toBeNull();
    else expect(style?.getAttribute('data-usage-style')).toBe(kind.startsWith('gemini') ? 'none' : 'tokens-cost');
  });
});

describe('IDX-1124 a local model is not pay-per-token', () => {
  it('a local custom endpoint reports no usage meter', () => {
    const local = makeProfile({ id: 'o', label: 'Ollama', kind: 'claude-custom', config: { endpointMode: 'local', baseUrl: 'http://localhost:11434' } });
    expect(capabilitiesOf(local).usageStyle).toBe('none');
    expect(capabilitiesOf(makeProfile({ id: 'g', label: 'GW', kind: 'claude-custom', config: { endpointMode: 'gateway' } })).usageStyle).toBe('tokens-cost');
  });
});

describe('IDX-278 the switch asks first', () => {
  const setup = () => {
    const s = makeSession({ id: 's1', profileId: 'personal', projectId: 'p1' });
    const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-subscription' });
    const key = makeProfile({ id: 'key', label: 'Key', kind: 'claude-api-key', metered: true, consentedProjects: ['p1'] });
    const client = createFakeHost({ 'session.setAccount': ((p: { profileId: string }) => ({ ...s, profileId: p.profileId })) as never });
    const view = renderWithIdx(<ContinueWithAccount sessionId="s1" />, { client, state: { sessions: { s1: s }, profiles: [personal, key], activeProjectId: 'p1' } });
    return { ...view, client };
  };
  const pick = async (user: ReturnType<typeof setup>['user']) => {
    await user.click(screen.getByRole('button', { name: new RegExp(ACCOUNTS.copy.continueWith) }));
    await user.click(await screen.findByRole('menuitem', { name: /Key/ }));
  };

  it('picking an account shows what changes first and does nothing until Continue', async () => {
    const { user, client } = setup();
    await pick(user);
    const list = await screen.findByTestId('switch-warning');
    expect(list).toHaveTextContent('Billing changes: Flat plan becomes Pay per token.');
    expect(list).toHaveTextContent('Phone access');
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false);
    await user.click(screen.getByRole('button', { name: CAPABILITY_COPY.switch.cancel }));
    expect(screen.queryByTestId('switch-warning')).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false);
  });

  it('Continue switches the chat (the user pressed it; nothing switched on its own)', async () => {
    const { user, client } = setup();
    await pick(user);
    await user.click(await screen.findByRole('button', { name: CAPABILITY_COPY.switch.confirm }));
    await waitFor(() => expect(client.calls).toContainEqual({ method: 'session.setAccount', params: { sessionId: 's1', profileId: 'key' } }));
  });
});

describe('IDX-278 phone access follows the account', () => {
  const header = (kind: AccountKindId) => {
    const p = makeProfile({ id: 'a1', label: 'A', kind, provider: 'claude' });
    const client = createFakeHost({ 'session.phoneState': () => ({ status: 'off' }) });
    return renderWithIdx(<SessionHeader />, {
      client, state: {
        activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, profiles: [p],
        projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/r/site' }) },
        sessions: { s1: makeSession({ id: 's1', projectId: 'p1', title: 'Fix', profileId: 'a1', providerSessionId: 'prov-1' }) },
      },
    });
  };
  // ticket 632 (H5): the header has no "Continue on phone" button any more; the menu item is the one place, greyed with the reason.
  it('on an API key account there is no phone row (it cannot work there; ticket 632)', async () => {
    const { user } = header('claude-api-key');
    expect(screen.queryByTestId('phone-connect')).toBeNull();
    await user.click(await screen.findByRole('button', { name: 'More chat actions' }));
    expect((await openGroup(user, 'More')).queryByRole('option', { name: /Allow phone access/ })).toBeNull();
  });
  it('on a subscription account the menu item works as before', async () => {
    const { user } = header('claude-subscription');
    await user.click(await screen.findByRole('button', { name: 'More chat actions' }));
    // ticket 632: Allow phone access lives under More ▸.
    const item = (await openGroup(user, 'More')).getByRole('option', { name: /Allow phone access/ });
    expect(item).not.toHaveAttribute('aria-disabled', 'true');
  });
});

/** The lint: a feature is never decided by an account kind outside the capability table and its hook. */
describe('IDX-278 no scattered kind checks', () => {
  const walk = (dir: string, out: string[] = []): string[] => {
    for (const n of readdirSync(dir)) {
      const p = join(dir, n);
      if (n === 'node_modules' || n === 'dist') continue;
      if (statSync(p).isDirectory()) walk(p, out);
      else if (/\.(ts|tsx)$/.test(n) && !/\.test\.|\.testkit\./.test(n)) out.push(p);
    }
    return out;
  };
  // Existing, reviewed uses (form fields and credential plumbing). The count per file may only go down.
  const BASELINE: Record<string, number> = {
    'apps/host/src/accounts/account-env.ts': 3, 'apps/host/src/accounts/account-service.ts': 9, 'apps/host/src/profiles/profile-service.ts': 5 /* IDX-1821: the built-in Gemini account reads its CLI sign-in kind to decide billing */,
    'apps/renderer/src/composer/CustomModelDialog.tsx': 2, 'apps/renderer/src/settings/Accounts.tsx': 6,
  };
  it('counts of `kind === \'claude-…\'`-style checks never grow, and none appear in a new file', () => {
    const root = join(__dirname, '../../../..');
    const re = /[kK]ind\)? *(===|!==|==|!=) *'(claude|gemini|antigravity)-|kind\.startsWith/g;
    const found: Record<string, number> = {};
    for (const base of ['apps/renderer/src', 'apps/host/src', 'apps/desktop/src']) {
      for (const f of walk(join(root, base))) {
        const n = (readFileSync(f, 'utf8').match(re) ?? []).length;
        if (n > 0) found[relative(root, f)] = n;
      }
    }
    for (const [file, n] of Object.entries(found)) expect(n, `${file} has ${n} kind checks (baseline ${BASELINE[file] ?? 0}); read ACCOUNT_CAPABILITIES instead`).toBeLessThanOrEqual(BASELINE[file] ?? 0);
  });
});
