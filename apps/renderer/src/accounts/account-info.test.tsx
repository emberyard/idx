import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { ACCOUNTS } from '#config';
import type { AccountInfo, AccountUsage, Profile } from '../host/rpc';
import { SettingsView } from '../settings/SettingsView';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { glanceEntries, glanceText, headroom, infoRows, usageLines } from './info';
import { useAccountMeta } from './meta';

const I = ACCOUNTS.info;
const NOW = 1_800_000_000_000;
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const main = makeProfile({ id: 'main', label: 'Main', kind: 'claude-subscription', folder: '/d/accounts/main/claude', folderOrigin: 'idx-made', sharingMode: 'share' });
const key = makeProfile({ id: 'key', label: 'API', kind: 'claude-api-key', metered: true });
const gem = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const usage = (id: string): AccountUsage => ({ accountId: id, updatedAt: NOW - 120_000, windows: [
  { id: 'five_hour', percent: 38, resetsAt: NOW + 3_600_000 }, { id: 'seven_day', percent: 21, resetsAt: NOW + 5 * 86_400_000 },
] });

describe('IDX-284 what an account can do, in its information', () => {
  it('a subscription can do the plan features; an API-key account says what it cannot', () => {
    const rowsOf = (account: Profile) => infoRows({ account, details: undefined, status: undefined, usage: undefined, info: undefined, now: NOW, text: { status: undefined } });
    const sub = rowsOf(main).find((r) => r.id === 'canDo')!.value;
    expect(sub).toMatch(/Can: Phone access, claude\.ai connectors, Fast mode, Routines, Web search\./);
    const k = rowsOf(key).find((r) => r.id === 'canDo')!.value;
    expect(k).toMatch(/Can: Fast mode, Web search\./);
    expect(k).toMatch(/Cannot: Phone access, claude\.ai connectors, Routines\./);
    expect(rowsOf(key).find((r) => r.id === 'billing')!.value).toBe('Pay per token');
  });
});

describe('ticket 282 information model (pure)', () => {
  it('every value is from the CLI or the app; what is missing reads Not reported (no tier is invented)', () => {
    const rows = infoRows({ account: main, details: { plan: 'Max', email: 'maria@northwind.example' }, status: undefined, usage: undefined, info: undefined, now: NOW, text: { status: undefined } });
    const v = (id: string) => rows.find((r) => r.id === id)!.value;
    expect(v('agent')).toBe('Claude Code');
    expect(v('plan')).toBe('Max');
    expect(v('identity')).toBe('mar…@northwind.example');
    expect(rows.find((r) => r.id === 'identity')?.secret?.full).toBe('maria@northwind.example');
    expect(v('status')).toBe(I.notReported);
    expect(v('usage')).toBe(I.notReported);
    expect(v('models')).toBe(I.notReported);
    expect(v('usedBy')).toBe(I.notReported);
    expect(v('billing')).toBe('Flat plan');
    expect(v('signIn')).toBe('Subscription login');
    expect(v('shares')).toBe('Share my setup');
    expect(rows.map((r) => r.value).join(' ')).not.toMatch(/20x|tier/i);
  });

  it('with the host\'s facts: version, models listed, used by; usage lines carry the "as last reported" stamp', () => {
    const info: AccountInfo = { id: 'main', agent: 'claude', version: '2.1.295', usedBy: { projects: 2, chats: 4, lastUsedAt: NOW - 3 * 3_600_000 }, models: { count: 9, listedAt: NOW - 600_000 } };
    const rows = infoRows({ account: main, details: undefined, status: undefined, usage: usage('main'), info, now: NOW, text: { status: 'Signed in' } });
    const v = (id: string) => rows.find((r) => r.id === id)!.value;
    expect(v('agent')).toBe('Claude Code 2.1.295');
    expect(v('models')).toBe('9 models, listed 10m ago');
    expect(v('usedBy')).toBe('2 projects, 4 chats, last used 3h ago');
    expect(v('usage')).toContain('5-hour window 38% used');
    expect(v('usage')).toContain('as last reported 2m ago');
    expect(usageLines(usage('main'), NOW)).toHaveLength(2);
  });

  it('a pay-per-token account shows tokens and cost, never plan bars; Gemini usage is Not reported', () => {
    const k = infoRows({ account: key, details: undefined, status: undefined, usage: undefined, info: undefined, now: NOW, text: { status: undefined } });
    expect(k.find((r) => r.id === 'usage')?.value).toMatch(/Pay per token/);
    expect(k.find((r) => r.id === 'billing')?.value).toBe('Pay per token');
    const g = infoRows({ account: gem, details: undefined, status: undefined, usage: undefined, info: undefined, now: NOW, text: { status: undefined } });
    expect(g.find((r) => r.id === 'usage')?.value).toBe(I.notReported);
    expect(g.find((r) => r.id === 'agent')?.value).toBe('Gemini CLI');
  });

  it('headroom: weekly percent left, Pay per token, or Not reported', () => {
    expect(headroom(main, usage('main'), NOW)).toBe('79% of week left');
    expect(headroom(main, undefined, NOW)).toBe(I.glance.notReported);
    expect(headroom(key, undefined, NOW)).toBe(I.glance.payPerToken);
    expect(headroom(gem, undefined, NOW)).toBe(I.glance.notReported);
  });

  it('accounts that sign in as the same person say they share usage; the default is marked', () => {
    const a = makeProfile({ id: 'a', label: 'Main', kind: 'claude-subscription' });
    const b = makeProfile({ id: 'b', label: 'Copy', kind: 'claude-subscription' });
    const e = glanceEntries({ accounts: [a, b, key], details: { a: { email: 'x@y.z' }, b: { email: 'X@y.z' } }, usage: {}, defaultId: 'a', now: NOW, metered: (p) => p.metered === true });
    expect(e.find((x) => x.id === 'b')?.sharesWith).toBe('Main');
    expect(e.find((x) => x.id === 'a')?.isDefault).toBe(true);
    expect(e.find((x) => x.id === 'key')?.metered).toBe(true);
    expect(glanceText(e.find((x) => x.id === 'b')!)).toContain('shares usage with Main');
  });
});

describe('ticket 282 in Settings ▸ Accounts', () => {
  function setup(accounts: Profile[] = [personal, main, key]) {
    const client = createFakeHost({
      'profile.list': () => accounts,
      'account.status': ((p: { id: string }) => ({ id: p.id, state: 'signed-in', checkedAt: Date.now(), details: p.id === 'main' ? { plan: 'Max', email: 'maria@northwind.example' } : undefined })) as never,
      'account.folderState': (() => ({ id: 'main', exists: true, inUse: false, warnings: [] })) as never,
      'account.retiredFolders': (() => []) as never,
      'account.info': ((p: { id: string }) => ({ id: p.id, agent: 'claude', version: '2.1.295', usedBy: { projects: 1, chats: 2 } })) as never,
      'account.setNote': (() => ({ ok: true })) as never,
    } as never);
    useAccountMeta.setState({ details: { main: { plan: 'Max', email: 'maria@northwind.example' } }, usage: { main: { ...usage('main'), updatedAt: Date.now(), windows: [{ id: 'seven_day', percent: 21, resetsAt: Date.now() + 5 * 86_400_000 }] } }, loaded: true });
    const view = renderWithIdx(<SettingsView />, { client, state: { view: 'settings', settingsSection: 'profiles', activeProjectId: 'p1', profiles: accounts } });
    return { ...view, client };
  }

  it('the strip lists every account with billing and headroom, above the groups', async () => {
    setup();
    const strip = await screen.findByTestId('glance-strip');
    expect(strip).toHaveTextContent(I.glance.heading);
    expect(within(strip.querySelector('[data-glance="main"]') as HTMLElement).getByTestId('glance-headroom')).toHaveTextContent('79% of week left');
    expect(strip.querySelector('[data-glance="key"]')).toHaveTextContent('Pay per token');
    expect(strip.querySelectorAll('li')).toHaveLength(3);
  });

  it('Info opens the panel with the plain rows; the identity is masked until shown; the note is saved on leaving the field', async () => {
    const { user, client } = setup();
    await user.click(await screen.findByRole('button', { name: 'Main: more' }));
    await user.click(await screen.findByRole('menuitem', { name: /^Info/ }));
    const panel = await screen.findByTestId('account-info');
    await waitFor(() => expect(panel).toHaveTextContent('Claude Code 2.1.295'));
    expect(within(panel).getByTestId('info-identity')).toHaveTextContent('mar…@northwind.example');
    await user.click(within(panel).getByRole('button', { name: I.reveal }));
    expect(within(panel).getByTestId('info-identity')).toHaveTextContent('maria@northwind.example');
    expect(panel).toHaveTextContent('1 project, 2 chats');
    const note = within(panel).getByLabelText(I.rows.note);
    await user.type(note, 'work, 20x');
    await user.tab();
    await waitFor(() => expect(client.calls).toContainEqual({ method: 'account.setNote', params: { id: 'main', note: 'work, 20x' } }));
  });
});
