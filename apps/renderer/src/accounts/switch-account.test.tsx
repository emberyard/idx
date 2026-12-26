import { act, cleanup, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { CAPABILITY_COPY, MODEL_SWITCHER } from '#config';
import { Composer } from '../composer/Composer';
import { useForkTo } from '../chat/ForkToCli';
import { switchLines } from './capabilities';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession } from '../test/fixtures';
import { openModelTray } from '../test/modelTray';
import { renderWithIdx } from '../test/render';
import { profileForProject, setProjectDefaultAccount } from '../store/profiles';
import { usePrefs } from '../theme/prefs';

const main = makeProfile({ id: 'main', label: 'Main', kind: 'claude-subscription' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });
const key = makeProfile({ id: 'key', label: 'Key', kind: 'claude-api-key', metered: true });
const gem = makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-google' });
const state = (withSession: boolean) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
  activeSessionByProject: { p1: withSession ? 's1' : null },
  sessions: withSession ? { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'main', model: 'default' }) } : {},
  profiles: [main, work, key, gem], draft: { model: null, mode: 'ask' as const, profileId: 'main' },
});

describe('IDX-288 per-project default account', () => {
  it('a pinned default wins over the last one used; clearing it falls back; a pay-per-token account is never offered', async () => {
    usePrefs.getState().update({ profileByProject: { p1: 'work' }, defaultAccountByProject: {} });
    expect(profileForProject([main, work, key], 'p1')).toBe('work'); // last used
    setProjectDefaultAccount('p1', 'main');
    expect(profileForProject([main, work, key], 'p1')).toBe('main'); // pinned wins
    setProjectDefaultAccount('p1', 'key');
    expect(profileForProject([main, work, key], 'p1')).toBe('work'); // a metered pin is ignored (never auto-selected)
    setProjectDefaultAccount('p1', null);
    expect(usePrefs.getState().defaultAccountByProject).toEqual({});
  });
  it('the account menu pins and unpins the chosen account for the project', async () => {
    usePrefs.getState().update({ defaultAccountByProject: {} });
    const { user } = renderWithIdx(<Composer />, { client: createFakeHost(), state: state(false) });
    const tray = await openModelTray(user, /Agent, account, model and effort: Claude · Main/);
    // Ticket 1379: the project default lives in the filter button's menu.
    await user.click(within(tray).getByRole('button', { name: MODEL_SWITCHER.copy.filterLabel }));
    await user.click(within(tray).getByRole('option', { name: /^Use Main for new chats in this project/ }));
    expect(usePrefs.getState().defaultAccountByProject).toEqual({ p1: 'main' });
    await user.click(within(tray).getByRole('option', { name: /^Main is this project's default/ }));
    expect(usePrefs.getState().defaultAccountByProject).toEqual({});
  });
  it('on a pay-per-token account the pin is explained, not offered', async () => {
    const s = state(false);
    const { user } = renderWithIdx(<Composer />, { client: createFakeHost(), state: { ...s, draft: { ...s.draft, profileId: 'key', consentFor: 'key' } } });
    const tray = await openModelTray(user, /Agent, account, model and effort: Claude · Key/);
    await user.click(within(tray).getByRole('button', { name: MODEL_SWITCHER.copy.filterLabel }));
    expect(within(tray).getByRole('option', { name: CAPABILITY_COPY.projectDefault.meteredNo })).toHaveAttribute('aria-disabled', 'true');
  });
});

/** Ticket 1953: the accounts of the chat's agent sit in the one model list, behind its "Account: …" row; one click on another asks the account-move warning. */
async function pickOtherAccount(user: Parameters<typeof openModelTray>[0], name: string): Promise<void> {
  if (!screen.queryByRole('radiogroup', { name: MODEL_SWITCHER.copy.account.menuLabel })) {
    const tray = await openModelTray(user, /Agent, account, model and effort/);
    await user.click(within(tray).getByRole('button', { name: /^Account: / }));
  }
  const menu = await screen.findByRole('radiogroup', { name: MODEL_SWITCHER.copy.account.menuLabel });
  await user.click(within(menu).getByRole('radio', { name: new RegExp(`^${name}`) }));
}

describe('IDX-288 switching a started chat', () => {
  it('lists only the same agent, shows the warning with limits and history, and moves the chat only after Continue', async () => {
    const client = createFakeHost({ 'session.setAccount': ((p: { sessionId: string; profileId: string }) => makeSession({ id: p.sessionId, projectId: 'p1', profileId: p.profileId, model: 'default' })) as never } as never);
    const { user } = renderWithIdx(<Composer />, { client, state: state(true) });
    // ticket 1266: the one picker; another account of the same agent moves this chat (after the warning); another agent is the hand-over.
    await pickOtherAccount(user, 'Work');
    const warn = await screen.findByTestId('switch-warning');
    expect(warn).toHaveTextContent("Limits differ: from now on this chat counts against Work's limits, not Main's.");
    expect(warn).toHaveTextContent(CAPABILITY_COPY.switch.history);
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false); // nothing moved yet
    await user.click(screen.getByRole('button', { name: CAPABILITY_COPY.switch.confirm }));
    await act(async () => undefined);
    expect(client.calls.find((c) => c.method === 'session.setAccount')?.params).toEqual({ sessionId: 's1', profileId: 'work' });
  });
  it('Stay changes nothing, and a metered target still asks for its project confirm after the warning', async () => {
    const client = createFakeHost();
    const { user } = renderWithIdx(<Composer />, { client, state: state(true) });
    await pickOtherAccount(user, 'Work');
    await user.click(await screen.findByRole('button', { name: CAPABILITY_COPY.switch.cancel }));
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false);
    await pickOtherAccount(user, 'Key');
    expect(await screen.findByTestId('switch-warning')).toHaveTextContent('Billing changes: Flat plan becomes Pay per token.');
    await user.click(screen.getByRole('button', { name: CAPABILITY_COPY.switch.confirm }));
    expect(client.calls.some((c) => c.method === 'session.setAccount')).toBe(false); // the metered confirm comes first
    expect(await screen.findByText(/billed per token/i)).toBeInTheDocument();
  });
});

describe('ticket 1649: the switch confirm says when the chat is bigger than the target can take', () => {
  const ctx = (used: number) => makeMessage({ id: 'c1', sessionId: 's1', role: 'system', ts: 1, parts: [{ type: 'context', usedTokens: used, maxTokens: 1_000_000, percentage: used / 10_000 }] } as never);
  const open = async (used: number, targetModels: Array<Record<string, unknown>>) => {
    const client = createFakeHost({ 'account.models': (() => ({ models: targetModels, source: 'cli' })) as never } as never);
    const s = state(true);
    const withModel = { ...s, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'main', model: 'big' }) }, messages: { s1: [ctx(used)] } };
    const { user } = renderWithIdx(<Composer />, { client, state: withModel as never });
    await pickOtherAccount(user, 'Work');
    return screen.findByTestId('switch-warning');
  };
  it('adds a line when the chat holds more than the target\'s stated window', async () => {
    const warn = await open(400_000, [{ value: 'big', displayName: 'Big', description: '', facts: { contextTokens: 200_000 } }]);
    await waitFor(() => expect(warn).toHaveTextContent(CAPABILITY_COPY.switch.contextTooBig('400k', '200k', 'Work')));
  });
  it('says nothing when the window is not stated or the chat fits', async () => {
    const unknown = await open(400_000, [{ value: 'big', displayName: 'Big', description: '' }]);
    expect(unknown.textContent).not.toMatch(/Prompt is too long/);
  });
  it('says nothing when the chat fits', async () => {
    const fits = await open(100_000, [{ value: 'big', displayName: 'Big', description: '', facts: { contextTokens: 200_000 } }]);
    await new Promise((r) => setTimeout(r, 50));
    expect(fits.textContent).not.toMatch(/Prompt is too long/);
  });
});

describe('ticket 1660: another Claude account re-reads the chat', () => {
  const ctx = (used: number) => makeMessage({ id: 'c1', sessionId: 's1', role: 'system', ts: 1, parts: [{ type: 'context', usedTokens: used, maxTokens: 1_000_000, percentage: used / 10_000 }] } as never);
  const open = async (messages: unknown[]) => {
    const client = createFakeHost({ 'account.models': (() => ({ models: [], source: 'cli' })) as never } as never);
    const s = state(true);
    const { user } = renderWithIdx(<Composer />, { client, state: { ...s, messages: { s1: messages } } as never });
    await pickOtherAccount(user, 'Work');
    return { warn: await screen.findByTestId('switch-warning'), user };
  };
  it('pure: only for two different Claude accounts', () => {
    const S = CAPABILITY_COPY.switch;
    expect(switchLines(main, work)).toContain(S.otherClaude(null));
    expect(switchLines(main, main)).not.toContain(S.otherClaude(null));
    expect(switchLines(main, gem)).not.toContain(S.otherClaude(null));
    expect(switchLines(gem, main).some((l) => l.includes('private thinking'))).toBe(false);
    expect(switchLines(main, work, 250_000)).toContain(S.otherClaude('250k'));
  });
  it('shows the line with the size when known, without a figure when unknown, and never says 0', async () => {
    const known = await open([ctx(250_000)]);
    expect(known.warn).toHaveTextContent(CAPABILITY_COPY.switch.otherClaude('250k'));
  });
  it('unknown size: the line has no figure', async () => {
    const { warn } = await open([]);
    expect(warn).toHaveTextContent(CAPABILITY_COPY.switch.otherClaude(null));
    expect(warn.textContent).not.toMatch(/about 0/);
    expect(screen.queryByTestId('switch-handoff')).toBeNull();
  });
  it('the hand-off action appears only above the threshold and opens the hand-off with the target account', async () => {
    const small = await open([ctx(CAPABILITY_COPY.switch.handoffAboveTokens)]);
    expect(small.warn).toBeInTheDocument();
    expect(screen.queryByTestId('switch-handoff')).toBeNull();
    cleanup();
    const { user } = await open([ctx(CAPABILITY_COPY.switch.handoffAboveTokens + 1)]);
    await user.click(await screen.findByRole('button', { name: CAPABILITY_COPY.switch.handoff }));
    expect(useForkTo.getState()).toMatchObject({ sessionId: 's1', handoff: true, profileId: 'work' });
    useForkTo.getState().close();
  });
});
