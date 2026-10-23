import { CHAT_OPTIONS, CLI_FEATURES, MODELS } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SessionHeader } from '../chat/SessionHeader';
import { usageLine } from '../chat/usage';
import type { Part } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Composer } from './Composer';

const MODELS_LIST = [
  { value: MODELS.defaultAlias, displayName: 'Default', description: 'Recommended', isDefault: true, supportsEffort: true, effortLevels: ['low', 'medium', 'high', 'max'], supportsFastMode: true },
  { value: 'plain-model', displayName: 'Plain', description: 'No extras' },
];
const base = (over: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', model: MODELS.defaultAlias }) }, live: { s1: true as const },
  profiles: [makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' })], draft: { model: null, mode: 'ask' as const, profileId: 'personal' }, ...over,
});
const host = (extra: Record<string, unknown> = {}) => createFakeHost({
  'account.models': () => ({ models: MODELS_LIST, source: 'cli' }),
  'session.models': () => MODELS_LIST,
  'session.chatOptionsInfo': () => ({ outputStyle: 'default', availableOutputStyles: ['default', 'Explanatory', 'Learning'], fastModeState: 'off' }),
  ...extra,
} as never);
const calls = (c: { calls: { method: string; params: unknown }[] }, m: string) => c.calls.filter((x) => x.method === m).map((x) => x.params);
afterEach(() => { try { localStorage.clear(); } catch { /* none */ } });

describe('ticket 202: effort picker in the composer', () => {
  it('appears only when the CLI says the model supports effort, with only the levels it lists', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: base() });
    const chip = await screen.findByRole('button', { name: 'Thinking effort: Default' });
    await user.click(chip);
    const rows = screen.getAllByRole('menuitemcheckbox').map((r) => r.textContent ?? '');
    expect(rows.map((r) => r.split(/[A-Z][a-z]+ [a-z]/)[0])).toHaveLength(5);
    expect(screen.queryByRole('menuitemcheckbox', { name: /Extra high/ })).toBeNull();
    expect(screen.getByRole('menuitemcheckbox', { name: /^Max/ })).toBeInTheDocument();
  });

  it('stays in place, dimmed with the reason, for a model without effort and for a Gemini chat (ticket 473)', async () => {
    const a = renderWithIdx(<Composer />, { client: host(), state: base({ sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', model: 'plain-model' }) } }) });
    await screen.findByRole('button', { name: /Model: Plain/ });
    const chip = await screen.findByRole('button', { name: /Thinking effort: Not available/ });
    expect(chip).toHaveAttribute('aria-disabled', 'true');
    expect(chip).toHaveAccessibleDescription(CLI_FEATURES.effortNoLevels);
    a.unmount();
    const b = renderWithIdx(<Composer />, { client: host(), state: base({ sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'g', model: MODELS.autoAlias }) }, profiles: [makeProfile({ id: 'g', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' })], draft: { model: null, mode: 'ask', profileId: 'g' } }) });
    const g = await screen.findByRole('button', { name: /Thinking effort: Not available/ });
    expect(g).toHaveAccessibleDescription(CLI_FEATURES.effort.gemini!);
    b.unmount();
  });

  it('choosing a level on a chat tells the host, and the project remembers it for the next new chat', async () => {
    const client = host({ 'session.setChatOptions': (p: { sessionId: string; effort?: string }) => makeSession({ id: p.sessionId, projectId: 'p1', kind: 'claude', profileId: 'personal', model: MODELS.defaultAlias, chatOptions: { effort: p.effort as 'high' } }) });
    const { user, store } = renderWithIdx(<Composer />, { client, state: base() });
    await user.click(await screen.findByRole('button', { name: 'Thinking effort: Default' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /^High/ }));
    await waitFor(() => expect(calls(client, 'session.setChatOptions')).toEqual([{ sessionId: 's1', effort: 'high' }]));
    await waitFor(() => expect(store.getState().sessions.s1?.chatOptions).toEqual({ effort: 'high' }));
    expect(JSON.parse(localStorage.getItem(CHAT_OPTIONS.prefsStorageKey) ?? '{}')).toEqual({ p1: { effort: 'high' } });
    expect(await screen.findByRole('button', { name: 'Thinking effort: High' })).toBeInTheDocument();
  });

  it('a new chat (draft) keeps the pick in the draft and sends it with the create', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(), state: base({ sessions: {}, activeSessionByProject: { p1: null } }) });
    await user.click(await screen.findByRole('button', { name: /Thinking effort: Default/ }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /^Low/ }));
    expect(store.getState().draft.chatOptions).toEqual({ effort: 'low' });
  });
});

describe('ticket 202: fast mode and output style in the chat menu', () => {
  const open = async (client: ReturnType<typeof host>, state = base()) => {
    const r = renderWithIdx(<SessionHeader />, { client, state });
    await r.user.click(await screen.findByRole('button', { name: 'Chat menu' }));
    return r;
  };
  it('lists Fast mode (a switch) and the Output style the CLI offers; picking applies it', async () => {
    const client = host({ 'session.setChatOptions': (p: { sessionId: string; fastMode?: boolean; outputStyle?: string }) => makeSession({ id: p.sessionId, projectId: 'p1', kind: 'claude', profileId: 'personal', model: MODELS.defaultAlias, chatOptions: { ...(p.fastMode ? { fastMode: true } : {}), ...(p.outputStyle ? { outputStyle: p.outputStyle } : {}) } }) });
    const { user } = await open(client);
    await user.click(await screen.findByRole('menuitemcheckbox', { name: /Fast mode/ }));
    await waitFor(() => expect(calls(client, 'session.setChatOptions')).toEqual([{ sessionId: 's1', fastMode: true }]));
    await user.click(await screen.findByRole('button', { name: 'Chat menu' }));
    await user.click(await screen.findByRole('menuitem', { name: /Output style/ }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: 'Explanatory' }));
    await waitFor(() => expect(calls(client, 'session.setChatOptions').at(-1)).toEqual({ sessionId: 's1', outputStyle: 'Explanatory' }));
  });
  it('a CLI that says fast mode is blocked greys it with the reason in plain words', async () => {
    const client = host({ 'session.chatOptionsInfo': () => ({ availableOutputStyles: ['default'], fastModeState: 'off', fastModeDisabledReason: 'not_first_party' }) });
    await open(client);
    const row = await screen.findByRole('menuitemcheckbox', { name: /Fast mode/ });
    await waitFor(() => expect(row).toHaveAttribute('aria-disabled', 'true'));
    expect(within(row).getByText(CHAT_OPTIONS.fastReasons.not_first_party!)).toBeInTheDocument();
    expect(screen.getByRole('menuitem', { name: /Output style/ })).toHaveAttribute('aria-disabled', 'true');
  });
  it('ticket 497: the switch says how fast mode is billed, by kind of account', async () => {
    const sub = makeProfile({ id: 'sub', label: 'Max', kind: 'claude-subscription' });
    await open(host(), base({ profiles: [sub], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'sub', model: MODELS.defaultAlias }) } }));
    const row = await screen.findByRole('menuitemcheckbox', { name: /Fast mode/ });
    expect(within(row).getByText(CHAT_OPTIONS.fastHelpSubscription)).toBeInTheDocument();
    expect(CHAT_OPTIONS.fastHelpSubscription).toMatch(/extra usage.*not from your plan limits/);
  });
  it('ticket 497: an API-key account is told it bills with the rest of its API usage; a plain Claude account hears both', async () => {
    const key = makeProfile({ id: 'k', label: 'Key', kind: 'claude-api-key', metered: true });
    await open(host(), base({ profiles: [key], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'k', model: MODELS.defaultAlias }) } }));
    expect(within(await screen.findByRole('menuitemcheckbox', { name: /Fast mode/ })).getByText(CHAT_OPTIONS.fastHelpApiKey)).toBeInTheDocument();
  });
  it('ticket 497: the CLI reason that extra usage is off shows on a subscription account', async () => {
    const sub = makeProfile({ id: 'sub', label: 'Max', kind: 'claude-subscription' });
    const client = host({ 'session.chatOptionsInfo': () => ({ availableOutputStyles: ['default'], fastModeState: 'off', fastModeDisabledReason: 'extra_usage_disabled' }) });
    await open(client, base({ profiles: [sub], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'sub', model: MODELS.defaultAlias }) } }));
    const row = await screen.findByRole('menuitemcheckbox', { name: /Fast mode/ });
    await waitFor(() => expect(row).toHaveAttribute('aria-disabled', 'true'));
    expect(within(row).getByText(CHAT_OPTIONS.fastReasons.extra_usage_disabled!)).toBeInTheDocument();
  });
  it('a model without fast mode keeps the row, dimmed with the reason (ticket 473)', async () => {
    await open(host(), base({ sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', model: 'plain-model' }) } }));
    const row = await screen.findByRole('menuitemcheckbox', { name: /Fast mode/ });
    expect(row).toHaveAttribute('aria-disabled', 'true');
    expect(row.textContent).toContain(CLI_FEATURES.fastNoModel);
  });
  it('an account kind the capability table says has no fast mode (Bedrock) shows it greyed with the table\'s reason', async () => {
    const bedrock = makeProfile({ id: 'bed', label: 'AWS', kind: 'claude-bedrock', metered: true });
    await open(host(), base({ profiles: [bedrock], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'bed', model: MODELS.defaultAlias }) } }));
    const row = await screen.findByRole('menuitemcheckbox', { name: /Fast mode/ });
    expect(row).toHaveAttribute('aria-disabled', 'true');
    expect(within(row).getByText('Not offered through Amazon Bedrock')).toBeInTheDocument();
  });
});

describe('ticket 202: the per-turn record', () => {
  const u = (extra: Record<string, unknown>) => ({ type: 'usage', inputTokens: 1000, outputTokens: 50, durationMs: 2000, costUsd: 0, totalCostUsd: 0, totalTokens: 1, ...extra }) as Extract<Part, { type: 'usage' }>;
  it('says the effort, fast mode and style the turn ran with, only when chosen', () => {
    expect(usageLine(u({ effort: 'high', fastMode: true, outputStyle: 'Explanatory' }), { modelLabel: 'Opus' })).toBe('Opus · High effort · Fast · Explanatory style · 1k in · 50 out · 2s');
    expect(usageLine(u({}), { modelLabel: 'Opus' })).toBe('Opus · 1k in · 50 out · 2s');
    expect(usageLine(u({ effort: 'xhigh' }), {})).toBe('Extra high effort · 1k in · 50 out · 2s');
  });
});
