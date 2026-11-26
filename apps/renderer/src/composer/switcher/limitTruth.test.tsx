import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { LIMIT_CONTINUE_COPY, MODEL_SWITCHER } from '#config';
import type { AccountUsage, Message, ModelInfo } from '../../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../../test/fixtures';
import { createFakeHost } from '../../test/fakeHost';
import { openModelTray } from '../../test/modelTray';
import { renderWithIdx } from '../../test/render';
import { chatReach } from '../../accounts/limit';
import { useAccountMeta } from '../../accounts/meta';
import { LimitReached } from '../../accounts/LimitReached';
import { Composer } from '../Composer';
import { useSwitcher } from './ModelSwitcher';
import { accountReaches, agentGroups, limitShort, limitState, planSwitch, roomyAccount, suggestedLabel, switchAccount } from './switcherModel';

/** ticket 1340: one limit truth per account (picker rows and the limit bar agree), the same-agent account offered first, the chip names the account. */

const C = MODEL_SWITCHER.copy;
const HOUR = 3_600_000;
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const agyA = makeProfile({ id: 'agy1', label: 'Agy one', provider: 'gemini', kind: 'antigravity-default' } as never);
const agyB = makeProfile({ id: 'agy2', label: 'Agy two', provider: 'gemini', kind: 'antigravity-google' } as never);
const usage = (accountId: string, windows: AccountUsage['windows'], updatedAt = 1): AccountUsage => ({ accountId, windows, updatedAt });
/** The owner's case: the usage report still says 39% used (61% left), the chat's own notice says the limit is reached, with no reset time. */
const roomReport = usage('personal', [{ id: 'five_hour', percent: 39, resetsAt: Date.now() + 2 * HOUR }]);
const notice = (ts = Date.now(), resetsAt?: number): Message => makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts, parts: [{ type: 'notice', kind: 'limit', title: 'Usage limit reached', limitStatus: 'rejected', tone: 'error', ...(resetsAt !== undefined ? { resetsAt } : {}) }] });
const user1 = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', ts: 1, parts: [textPart('hi')] });
const when = (at: number) => `T${Math.round((at - Date.now()) / 60_000)}`;

beforeEach(() => { act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); useSwitcher.getState().close(); }); });

describe('C: a row never shows room the limit bar denies', () => {
  it('the chat\'s own notice makes its account limited in the picker, as in the bar; the other account keeps its own percent', () => {
    const now = Date.now();
    const messages = [user1, notice(now - 1000)];
    const u = { personal: roomReport, work: usage('work', [{ id: 'seven_day', percent: 39, resetsAt: now + 50 * HOUR }]) };
    const bar = chatReach(u.personal, messages, now, 'opus');
    expect(bar).not.toBeNull();
    const reaches = accountReaches([personal, work], u, [{ id: 's1', profileId: 'personal', messages, model: 'opus' }], now, 's1');
    expect(reaches.personal).toEqual(bar);
    const groups = agentGroups([personal, work], u, [], now, when, reaches);
    const [p, w] = groups[0]!.accounts;
    expect(p!.limit.tone).toBe('limited');
    expect(limitShort(p!.limit).text).toBe('Limit reached');
    expect(p!.limit.text).toBe(C.limit.limited(null));
    expect(p!.limit.text).toContain('reset time not reported');
    expect(w!.limit).toMatchObject({ tone: 'ok', percentUsed: 39 });
    expect(w!.limit.text).toBe(C.limit.left(61, 'This week', when(now + 50 * HOUR)));
  });

  it('a limited row names the window and its reset when known', () => {
    const at = Date.now() + 3 * HOUR;
    const s = limitState(personal, usage('personal', [{ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: at }]), Date.now(), when);
    expect(s).toMatchObject({ tone: 'limited', text: `Weekly limit reached · resets ${when(at)}` });
    // Without a reach passed, the usage alone decides (old behaviour kept for callers that have no chat).
    expect(limitState(personal, roomReport, Date.now(), when).tone).toBe('ok');
    // A reach passed explicitly wins over a report that still shows room.
    expect(limitState(personal, roomReport, Date.now(), when, { windowId: null, name: 'Usage', resetsAt: undefined }).tone).toBe('limited');
  });

  it('the picker row of the limited account says Limit reached in the red limit token, and the account in use is marked', async () => {
    useAccountMeta.setState({ usage: { personal: roomReport } });
    const state = {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles: [personal, work],
      activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'personal' }) },
      messages: { s1: [user1, notice(Date.now() - 1000)] },
    } as never;
    const models: ModelInfo[] = [{ value: 'opus', displayName: 'Opus', description: '' } as ModelInfo];
    const { user } = renderWithIdx(<Composer />, { client: createFakeHost({ 'account.models': () => ({ models, source: 'cli' }), 'session.models': () => models } as never), state });
    const tray = await openModelTray(user);
    // Ticket 1379: one column. The agent chip carries the limit dot in the one limit colour (red: reached); the account in use is the quiet heading over its models, with its limit.
    const chip = tray.querySelector('[data-switch-agent="claude"]')!;
    const dot = chip.querySelector('[data-limit-mark]')!;
    expect(dot.getAttribute('data-limit-mark')).toBe('limited');
    expect(dot.className).toContain('bg-danger');
    expect(dot.className).not.toMatch(/attn/);
    // Ticket 1402: the account row names each account with its own limit; the one in use is ticked and says Limit reached in amber.
    const row = within(tray).getByRole('group', { name: C.accountRow('Claude') });
    const mine = within(row).getByRole('button', { name: /^Personal/ });
    expect(mine).toHaveAttribute('data-in-use');
    const lim = mine.querySelector('[data-account-limit]')!;
    expect(lim.textContent).toBe(C.short.limited);
    expect(lim.className).toContain('text-danger-text');
    expect(lim.className).not.toMatch(/attn/);
    // Its bar is the one limit bar: an empty red track (nothing left).
    expect(mine.querySelector('[data-account-bar]')).toHaveAttribute('data-state', 'reached');
    expect(within(tray).getByRole('option', { name: /^Opus/ }).querySelector(`[aria-label="${C.inUse}"], [aria-label="${C.current}"]`)).toBeTruthy();
    // The other account is not at its limit.
    expect(within(row).getByRole('button', { name: /^Work/ }).textContent).not.toMatch(/Limit reached/);
  });
});

describe('D: Switch agent offers another account of the same agent first', () => {
  it('roomy account: same agent, not this one, not limited, not pay per use; labelled "Claude · Work · 61% left"', () => {
    const now = Date.now();
    const a = [switchAccount(personal, undefined, now, when, { windowId: null, name: 'Usage', resetsAt: undefined }), switchAccount(work, usage('work', [{ id: 'five_hour', percent: 39 }]), now, when)];
    const pick = roomyAccount(a, a[0]);
    expect(pick?.id).toBe('work');
    expect(suggestedLabel(pick!)).toBe('Claude · Work · 61% left');
    expect(roomyAccount([a[0]!, switchAccount(work, usage('work', [{ id: 'five_hour', percent: 100, status: 'rejected' }]), now, when)], a[0])).toBeNull();
    const aws = makeProfile({ id: 'aws', label: 'AWS', kind: 'claude-bedrock', metered: true });
    expect(roomyAccount([a[0]!, switchAccount(aws, undefined, now, when)], a[0])).toBeNull();
  });

  it('a default account named like its agent is said once: "Gemini", never "Gemini · Gemini"', () => {
    const now = Date.now();
    const gem = switchAccount(makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-google' } as never), undefined, now, when);
    expect(gem.cliName).toBe('Gemini');
    expect(suggestedLabel(gem)).toBe('Gemini');
    const named = switchAccount(makeProfile({ id: 'gw', label: 'Work', provider: 'gemini', kind: 'gemini-google' } as never), undefined, now, when);
    expect(suggestedLabel(named)).toBe('Gemini · Work');
  });

  it('an account with no usage reading says nothing (ticket 1350: no filler line), is never room, and comes after one known to have room', () => {
    const now = Date.now();
    const cur = switchAccount(personal, undefined, now, when, { windowId: null, name: 'Usage', resetsAt: undefined });
    const unread = switchAccount(makeProfile({ id: 'side', label: 'Side', kind: 'claude-keychain' } as never), undefined, now, when);
    expect(limitShort(unread.limit)).toEqual({ text: '', hot: false });
    expect(unread.limit.unread).toBe(true);
    expect(suggestedLabel(unread)).toBe('Claude · Side');
    expect(roomyAccount([cur, unread], cur)?.id).toBe('side');
    const known = switchAccount(work, usage('work', [{ id: 'five_hour', percent: 90 }]), now, when);
    expect(roomyAccount([cur, unread, known], cur)?.id).toBe('work');
    // A pay-per-use account with no reading still says how it is paid.
    expect(limitShort(switchAccount(makeProfile({ id: 'k', label: 'Key', kind: 'claude-api-key', metered: true }), undefined, now, when).limit).text).toBe(C.short.pay);
  });

  it('picking another account of the same agent in an open chat is an account move (the existing move, whole history)', () => {
    const target = switchAccount(work, undefined, Date.now(), when);
    expect(planSwitch({ hasChat: true, currentAccountId: 'personal', currentAgent: 'claude', target, ready: true, hasMessages: true })).toEqual({ kind: 'account' });
    expect(planSwitch({ hasChat: false, currentAccountId: 'personal', currentAgent: 'claude', target, ready: true, hasMessages: false })).toEqual({ kind: 'draft' });
  });

  it('the limit bar shows Switch agent with only Claude accounts, and opens the picker on the roomy account, first and selected', async () => {
    useAccountMeta.setState({ usage: { personal: roomReport, work: usage('work', [{ id: 'five_hour', percent: 39 }]) } });
    const state = {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles: [personal, work],
      activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId: 'personal', permissionMode: 'bypass' }) },
      messages: { s1: [user1, notice(Date.now() - 1000)] },
    } as never;
    const models: ModelInfo[] = [{ value: 'opus', displayName: 'Opus', description: '' } as ModelInfo];
    const { user } = renderWithIdx(<><LimitReached sessionId="s1" /><Composer /></>, { client: createFakeHost({ 'account.models': () => ({ models, source: 'cli' }), 'session.models': () => models } as never), state });
    // No reset known: the bar says so once.
    expect(screen.getByTestId('limit-title').textContent).toBe('Claude Personal hit its limit · reset time not reported');
    const btn = screen.getByTestId('limit-handoff');
    expect(btn.getAttribute('data-suggest')).toBe('work');
    await user.click(btn);
    const tray = await screen.findByRole('dialog', { name: C.label });
    // Ticket 1379: the suggested account is the first heading in the list, and its first model is highlighted.
    const first = within(within(tray).getByRole('listbox')).getAllByRole('group')[0]!;
    expect(first.getAttribute('aria-label')).toContain('Claude \u00b7 Work \u00b7 61% left');
    expect(within(first).getAllByRole('option')[0]!.getAttribute('aria-selected')).toBe('true');
  });

  it('the Run without asking note says what to press, and keeps the rule', () => {
    expect(LIMIT_CONTINUE_COPY.unattended).toBe('It will not switch account by itself in Run without asking. Press Switch agent to continue.');
    expect(LIMIT_CONTINUE_COPY.cardTitle('Claude', 'Personal', undefined, true)).toBe('Claude Personal hit its limit · reset time not reported');
    expect(LIMIT_CONTINUE_COPY.cardTitle('Claude', 'Personal', '3:30pm', true)).toBe('Claude Personal hit its limit · resets 3:30pm');
  });
});

describe('E: the chip names the account when the agent has several', () => {
  const models: ModelInfo[] = [{ value: 'opus', displayName: 'Opus', description: '' } as ModelInfo];
  const client = () => createFakeHost({ 'account.models': () => ({ models, source: 'cli' }), 'session.models': () => models } as never);
  const chat = (profiles: unknown[], profileId: string) => ({
    activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/w' }) }, profiles,
    activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model: 'opus', profileId, kind: profileId.startsWith('agy') ? 'gemini' : 'claude' } as never) },
  }) as never;
  it('"Opus · Work" with two Claude accounts', async () => {
    renderWithIdx(<Composer />, { client: client(), state: chat([personal, work], 'work') });
    const chip = await screen.findByRole('button', { name: 'Model: Opus · Work' });
    expect(chip.querySelector('[data-picker-account]')!.textContent).toBe('· Work');
    expect(chip.querySelector('[data-picker-account]')!.className).toContain('truncate');
  });
  it('no account on the chip with one Claude account, even beside a Gemini and two Antigravity accounts', async () => {
    renderWithIdx(<Composer />, { client: client(), state: chat([personal, gem, agyA, agyB], 'personal') });
    const chip = await screen.findByRole('button', { name: 'Model: Opus' });
    expect(chip.querySelector('[data-picker-account]')).toBeNull();
  });
});
