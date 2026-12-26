import { MODEL_SWITCHER } from '#config';
import { act, screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { AccountUsage, ModelInfo } from '../../host/rpc';
import { useAccountMeta } from '../../accounts/meta';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { openModelTray, MODEL_WORD, findModelWord, openAccountList, pickAgent } from '../../test/modelTray';
import { renderWithIdx } from '../../test/render';
import { Composer } from '../Composer';
import { useSwitcher } from './ModelSwitcher';
import { LIMITS_TABLE } from '#config';

/*
 * ticket 1573 (account control and model picker): the three Claude accounts are chosen in the account control; the model picker lists each model once.
 * ticket 1402 (owner, 25 Nov): "in the model picker it's very hard to pick accounts; duplicate models are shown when we have multiple
 * accounts … after picking, the details we show are mostly trimmed." His three Claude accounts: each model once, the account a clear
 * one-click choice with its own limit, and the chip naming the account by its short name.
 */
const C = MODEL_SWITCHER.copy;
const m = (value: string, displayName: string): ModelInfo => ({ value, displayName, description: `${displayName} line` } as ModelInfo);
const CLAUDE = [m('opus', 'Opus 5.5'), m('sonnet', 'Sonnet 5.5'), m('haiku', 'Haiku 5.5')];
const main = makeProfile({ id: 'main', label: 'Main Claude Sub', kind: 'claude-subscription' });
const second = makeProfile({ id: 'second', label: 'Second Claude Sub', kind: 'claude-keychain' });
const dub = makeProfile({ id: 'dub', label: 'Claude Dubmate', kind: 'claude-keychain' });
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const profiles = [main, second, dub, gem];
const week = (id: string, percent: number): AccountUsage => ({ accountId: id, windows: [{ id: 'seven_day', percent, resetsAt: Date.now() + 86_400_000 }], updatedAt: Date.now() } as AccountUsage);
const host = () => createFakeHost({
  'account.models': (p: { id: string }) => ({ models: p.id === 'gem' ? [m('gemini-3-pro', 'Gemini 3 Pro')] : CLAUDE, source: 'cli' }),
  'session.models': () => CLAUDE,
  'session.setAccount': ((p: { sessionId: string; profileId: string }) => makeSession({ id: p.sessionId, projectId: 'p1', profileId: p.profileId, model: 'opus' })) as never,
} as never);
const base = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles };
const draft = () => ({ ...base, activeSessionByProject: { p1: null }, draft: { model: 'opus', mode: 'ask' as const, profileId: 'dub' } }) as never;
const started = () => ({ ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'dub' }) } }) as never;

beforeEach(() => {
  act(() => {
    useAccountMeta.setState({ usage: { main: week('main', 100), second: week('second', 11), dub: week('dub', 8) }, details: { main: { plan: 'Pro' }, second: { plan: 'Max 5x' }, dub: { plan: 'Max 20x' } } as never, loaded: true });
    useSwitcher.getState().close();
  });
});
const A = C.account;
const openAccounts = openAccountList;

describe('ticket 1573 three accounts of one agent', () => {
  it('ticket 1953: the one word names the model, and the account when it is not the usual one; no plan figure on it', async () => {
    renderWithIdx(<Composer />, { client: host(), state: started() });
    const chip = await findModelWord('Opus 5.5');
    expect(chip.querySelector('[data-picker-account]')?.textContent).toBe('Dubmate');
    expect(chip.querySelector('[data-picker-limit]')).toBeNull();
    expect(chip.textContent).not.toMatch(/%/);
  });

  it('the account menu groups by agent, higher plans first, with a bar that fills with what is LEFT and the words for it', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const menu = await openAccounts(user);
    const groups = within(menu).getAllByRole('group').map((g) => g.getAttribute('aria-label'));
    expect(groups).toEqual(['Claude']); // ticket 1707: other harnesses are the Harness picker's
    const claude = within(menu).getByRole('group', { name: 'Claude' });
    const rows = within(claude).getAllByRole('radio');
    expect(rows.map((r) => r.querySelector('[data-account-name]')?.textContent)).toEqual(['Dubmate', 'Second', 'Main']); // Max 20x, Max 5x, Pro
    expect(rows.map((r) => r.querySelector('[data-account-plan]')?.textContent)).toEqual(['Max 20x', 'Max 5x', 'Pro']);
    expect(rows.map((r) => r.querySelector('[data-account-bar]')?.getAttribute('aria-valuenow'))).toEqual(['92', '89', '0']); // LEFT, like the words
    expect(rows.map((r) => r.querySelector('[data-account-left]')?.textContent)).toEqual([expect.stringMatching(/^Week 92% left · resets .+ \d\d:\d\d$/), expect.stringMatching(/^Week 89% left · resets .+ \d\d:\d\d$/), expect.stringMatching(/^Week 0% left · resets .+/)]);
    expect(rows[0]).toHaveAttribute('aria-checked', 'true');
    expect(rows[1]).toHaveAttribute('aria-checked', 'false');
  });

  it('an account with no plan figure says Not reported', async () => {
    const gemDraft = { ...base, profiles: [...profiles, makeProfile({ id: 'gem9', label: 'Gemini Spare', provider: 'gemini', kind: 'gemini-default' })], activeSessionByProject: { p1: null }, draft: { model: null, mode: 'ask' as const, profileId: 'gem' } } as never;
    const { user } = renderWithIdx(<Composer />, { client: host(), state: gemDraft });
    const menu = await openAccounts(user);
    const gemRow = within(within(menu).getByRole('group', { name: 'Gemini' })).getAllByRole('radio')[0]!;
    expect(gemRow.querySelector('[data-account-left]')?.textContent).toBe(LIMITS_TABLE.copy.notReported);
  });

  it('with one account of the agent there is no account row or name; what is left is in the context ring (ticket 1944)', async () => {
    const one = { ...base, profiles: [dub, gem], activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'dub' }) } } as never;
    const { user } = renderWithIdx(<Composer />, { client: host(), state: one });
    const chip = await findModelWord('Opus 5.5');
    expect(chip.querySelector('[data-picker-account]')).toBeNull();
    expect(chip.textContent).not.toMatch(/%/);
    const tray = await openModelTray(user);
    await waitFor(() => expect(tray.querySelector('[data-tray-room]')).toHaveTextContent(/92%/));
    expect(tray.querySelector('[data-tray-account]')).toBeNull();
  });

  it('the model picker shows each model ONCE and has no account row', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    const tray = await openModelTray(user);
    const names = within(tray).getAllByRole('option').map((o) => (o.textContent ?? '').trim());
    for (const model of ['Opus 5.5', 'Sonnet 5.5', 'Haiku 5.5']) expect(names.filter((n) => n.startsWith(model))).toHaveLength(1);
    expect(tray.querySelector('[data-account-row]')).toBeNull();
    expect(within(tray).queryByRole('group', { name: C.accountRow('Claude') })).toBeNull();
  });

  it('search finds each model once (the account in view stands for it), never three look-alike rows', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    await openModelTray(user);
    await user.keyboard('opus');
    const tray = screen.getByRole('dialog', { name: C.label });
    const rows = within(tray).getAllByRole('option');
    expect(rows.filter((o) => (o.textContent ?? '').startsWith('Opus 5.5'))).toHaveLength(1);
    expect(rows[0]!.id).toContain('-opt-dub:opus');
  });

  it('a new chat takes another account in one click, with no question', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const menu = await openAccounts(user);
    await user.click(within(menu).getByRole('radio', { name: /^Second/ }));
    expect(store.getState().draft.profileId).toBe('second');
    expect(screen.queryByTestId('switch-warning')).toBeNull();
    await waitFor(() => expect(document.querySelector('[data-picker="all"] [data-picker-account]')?.textContent).toBe('Second'));
  });

  it('ticket 1953: a new chat takes another agent by picking its model in the one list', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    await pickAgent(user, /^Gemini/);
    expect(store.getState().draft.profileId).toBe('gem');
  });

  it('a started chat moves to another account after the usual warning; accounts of another agent are not offered', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: started() });
    const menu = await openAccounts(user);
    expect(within(menu).queryByRole('group', { name: 'Gemini' })).toBeNull();
    await user.click(within(menu).getByRole('radio', { name: /^Main/ }));
    expect(await screen.findByTestId('switch-warning')).toBeInTheDocument();
  });

  it('review: "Has quota left" on while the chat is on a full account still finds the model, once', async () => {
    const st = { ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'main' }) } } as never;
    const { usePrefs } = await import('../../theme/prefs');
    act(() => { usePrefs.getState().update({ pickerInclude: ['quota'] as never }); });
    try {
      const { user } = renderWithIdx(<Composer />, { client: host(), state: st });
      await openModelTray(user);
      await user.keyboard('opus');
      const tray = screen.getByRole('dialog', { name: C.label });
      const opus = within(tray).getAllByRole('option').filter((o) => (o.textContent ?? '').startsWith('Opus 5.5'));
      expect(opus).toHaveLength(1);
    } finally {
      act(() => { usePrefs.getState().update({ pickerInclude: [] }); });
    }
  });

  it('review: Switch agent at a limit opens the model list on the suggested account, first and selected', async () => {
    renderWithIdx(<Composer />, { client: host(), state: started() });
    await screen.findByRole('button', { name: MODEL_WORD });
    act(() => { useSwitcher.getState().open('s1', 'search', 'second'); });
    const tray = await screen.findByRole('dialog', { name: C.label });
    expect(within(tray).getAllByRole('option')[0]!.id).toContain('-opt-second:');
  });

  it('"Use before it resets" shows where the Limits block\'s rule fires (a lot of the week is unused and it refills within a day), never on a used-up account', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const menu = await openAccounts(user);
    const row = (name: RegExp) => within(menu).getByRole('radio', { name });
    expect(row(/^Dubmate/).querySelector('[data-account-use-first]')?.textContent).toBe(LIMITS_TABLE.copy.useBefore);
    expect(row(/^Second/).querySelector('[data-account-use-first]')).not.toBeNull();
    expect(row(/^Main/).querySelector('[data-account-use-first]')).toBeNull();
  });

  it('a pay-per-use account says so, and a local source sits in its own last group "On this Mac" (no bar, no limit)', async () => {
    const key = makeProfile({ id: 'key', label: 'Work key', kind: 'claude-api-key', metered: true });
    const ollama = makeProfile({ id: 'oll', label: 'Ollama', kind: 'claude-custom', metered: false, config: { endpointMode: 'local', baseUrl: 'http://127.0.0.1:11434' } as never });
    const st = { ...base, profiles: [main, second, dub, key, ollama, gem], activeSessionByProject: { p1: null }, draft: { model: 'opus', mode: 'ask' as const, profileId: 'dub' } } as never;
    const { user } = renderWithIdx(<Composer />, { client: host(), state: st });
    const menu = await openAccounts(user);
    const groups = within(menu).getAllByRole('group');
    expect(groups.map((g) => g.getAttribute('aria-label'))).toEqual(['Claude', A.localGroup]);
    const keyRow = within(within(menu).getByRole('group', { name: 'Claude' })).getByRole('radio', { name: /^Work key/ });
    expect(keyRow.querySelector('[data-account-left]')?.textContent).toBe(LIMITS_TABLE.copy.payPerUse);
    expect(keyRow.querySelector('[data-account-bar]')).toBeNull();
    const local = within(within(menu).getByRole('group', { name: A.localGroup })).getByRole('radio');
    expect(local.querySelector('[data-account-left]')?.textContent).toBe(A.localMeta);
    expect(local.querySelector('[data-account-bar]')).toBeNull();
  });

  it('choosing the account in use changes nothing and closes the menu; choosing keeps the keyboard flow (arrows move between rows)', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const menu = await openAccounts(user);
    await user.click(within(menu).getByRole('radio', { name: /^Dubmate/ }));
    expect(store.getState().draft.profileId).toBe('dub');
    expect(screen.queryByRole('radiogroup', { name: A.menuLabel })).toBeNull();
    const again = await openAccounts(user);
    const first = within(again).getAllByRole('radio')[0]!;
    first.focus();
    await user.keyboard('{ArrowDown}');
    expect(within(again).getAllByRole('radio')[1]).toHaveFocus();
  });
});

describe('ticket 1820, 2048 a used-up row says when it resets; "limit reached" only on the agent\u2019s own refusal', () => {
  it('shows "Week 0% left", or "Week: limit reached" once refused, with the reset, and never the use-before chip, even when the week refills within a day', async () => {
    act(() => { useAccountMeta.setState({ usage: { main: week('main', 100), second: week('second', 11), dub: { ...week('dub', 100), windows: week('dub', 100).windows.map((w) => ({ ...w, status: 'rejected' })) } } as never }); });
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const menu = await openAccounts(user);
    for (const [name, words] of [[/^Dubmate/, /^Week: limit reached · resets .+ \d\d:\d\d$/], [/^Main/, /^Week 0% left · resets .+ \d\d:\d\d$/]] as const) {
      const row = within(menu).getByRole('radio', { name });
      expect(row.querySelector('[data-account-left]')?.textContent).toMatch(words);
      expect(row.querySelector('[data-account-use-first]')).toBeNull();
    }
  });

  it('says the reset time was not reported when none was', async () => {
    act(() => { useAccountMeta.setState({ usage: { main: { accountId: 'main', windows: [{ id: 'seven_day', percent: 100, status: 'rejected', statusAt: Date.now() }], updatedAt: Date.now() }, second: week('second', 11), dub: week('dub', 8) } as never }); });
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft() });
    const menu = await openAccounts(user);
    expect(within(menu).getByRole('radio', { name: /^Main/ }).querySelector('[data-account-left]')?.textContent).toBe(C.limit.limited(null, 'Week: limit reached'));
  });
});

describe('ticket 1824 an account named like its agent is not said twice', () => {
  const gem2 = makeProfile({ id: 'gem2', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
  it('a sole account named like its agent is not said twice on the one word or in its name', async () => {
    const st = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles: [gem2], activeSessionByProject: { p1: null }, draft: { model: null, mode: 'ask' as const, profileId: 'gem2' } } as never;
    renderWithIdx(<Composer />, { client: host(), state: st });
    const word = await screen.findByRole('button', { name: MODEL_WORD });
    expect(word.querySelector('[data-picker-account]')).toBeNull();
    expect(word.getAttribute('aria-label')!.match(/Gemini/g)).toHaveLength(1);
  });
  it('with several accounts the account stays in the name', async () => {
    renderWithIdx(<Composer />, { client: host(), state: draft() });
    const word = await screen.findByRole('button', { name: MODEL_WORD });
    expect(word.querySelector('[data-picker-account]')?.textContent).toBe('Dubmate');
    expect(word.getAttribute('aria-label')).toContain('Dubmate');
  });
});
