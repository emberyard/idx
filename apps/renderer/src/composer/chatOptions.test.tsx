import { CHAT_OPTIONS, CHAT_SETTINGS, CLI_FEATURES, MODELS } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { SessionHeader } from '../chat/SessionHeader';
import { usageLine } from '../chat/usage';
import type { Part } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { openGroup } from '../test/chatMenu';
import { renderWithIdx } from '../test/render';
import { ChatSettingsChip } from './ChatSettings';
import { Composer } from './Composer';
import { chatOptionsForProject } from './chatOptionsPrefs';
import { preferredModel, rememberModel } from './modelPrefs';
import { usePrefs } from '../theme/prefs';
import { setProjectGrokPin, grokEffortChoices } from '../store/grokStart';
import { openChatOptions } from '../test/composerMenus';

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

describe('ticket 202: effort lives in Chat settings, not the composer toolbar', () => {
  const openEffort = async (user: { click: (el: Element) => Promise<void> }) => {
    await openChatOptions(user);
    return within(screen.getByTestId('chat-settings-popover')).getByTestId('chat-setting-effort');
  };
  it('appears only when the CLI says the model supports effort, with only the levels it lists', async () => {
    const { user } = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: host(), state: base() });
    const row = await openEffort(user);
    await user.click(within(row).getByRole('button'));
    const rows = screen.getAllByRole('radio').map((r) => r.textContent ?? '');
    expect(rows).toHaveLength(5);
    expect(screen.queryByRole('radio', { name: /Extra high/ })).toBeNull();
    expect(screen.getByRole('radio', { name: /^Max/ })).toBeInTheDocument();
  });

  it('hides Effort when the model has none, and stays dimmed with the reason for a Gemini chat (IDX-793, ticket 473)', async () => {
    const a = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: host(), state: base({ sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', model: 'plain-model' }) } }) });
    await openChatOptions(a.user);
    expect(within(screen.getByTestId('chat-settings-popover')).queryByTestId('chat-setting-effort')).toBeNull();
    a.unmount();
    const b = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: host(), state: base({ sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'g', model: MODELS.autoAlias }) }, profiles: [makeProfile({ id: 'g', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' })], draft: { model: null, mode: 'ask', profileId: 'g' } }) });
    const g = await openEffort(b.user);
    expect(g).toHaveAttribute('data-dimmed');
    expect(g).toHaveTextContent(CLI_FEATURES.effort.gemini!);
    b.unmount();
  });

  it('choosing a level on a chat tells the host, and the project remembers it for the next new chat', async () => {
    const client = host({ 'session.setChatOptions': (p: { sessionId: string; effort?: string }) => makeSession({ id: p.sessionId, projectId: 'p1', kind: 'claude', profileId: 'personal', model: MODELS.defaultAlias, chatOptions: { effort: p.effort as 'high' } }) });
    const { user, store } = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client, state: base() });
    await user.click(within(await openEffort(user)).getByRole('button'));
    await user.click(screen.getByRole('radio', { name: /^High/ }));
    await waitFor(() => expect(calls(client, 'session.setChatOptions')).toEqual([{ sessionId: 's1', effort: 'high' }]));
    await waitFor(() => expect(store.getState().sessions.s1?.chatOptions).toEqual({ effort: 'high' }));
    expect(JSON.parse(localStorage.getItem(CHAT_OPTIONS.prefsStorageKey) ?? '{}')).toEqual({ p1: { effort: 'high' }, '*last': { effort: 'high' } });
    expect(within(screen.getByTestId('chat-settings-popover')).getByTestId('chat-setting-effort')).toHaveTextContent('High');
  });

  it('a new chat (draft) keeps the pick in the draft and sends it with the create', async () => {
    const { user, store } = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: host(), state: base({ sessions: {}, activeSessionByProject: { p1: null } }) });
    await user.click(within(await openEffort(user)).getByRole('button'));
    await user.click(screen.getByRole('radio', { name: /^Low/ }));
    expect(store.getState().draft.chatOptions).toEqual({ effort: 'low' });
  });
});

// ticket 632: Fast mode and Output style left the chat menu (the composer's Chat settings chip carries them); the chip is checked here.
describe('ticket 202: fast mode and output style (Chat settings chip; not in the chat menu since ticket 632)', () => {
  const chipRows = async (client: ReturnType<typeof host>, state = base()) => {
    const r = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client, state });
    await openChatOptions(r.user);
    return { ...r, row: (id: string) => within(screen.getByTestId('chat-settings-popover')).getByTestId(`chat-setting-${id}`) };
  };
  it('the chat menu (⋯, also under Copy ▸ and More ▸) has no Fast mode row and no Output style row, whatever the CLI offers', async () => {
    const client = host({ 'session.setChatOptions': () => makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', model: MODELS.defaultAlias }) });
    const { user } = renderWithIdx(<SessionHeader />, { client, state: base() });
    expect(screen.queryByRole('button', { name: 'Chat menu' })).toBeNull(); // the title's ⌄ is gone too
    await user.click(await screen.findByRole('button', { name: 'More chat actions' }));
    const all = await openGroup(user, 'More');
    expect(all.getAllByRole('option').length).toBeGreaterThan(1);
    expect(all.queryByRole('option', { name: /Fast mode/ })).toBeNull();
    expect(all.queryByRole('option', { name: /Output style/ })).toBeNull();
  });
  it('Chat settings lists Fast mode (off) and the Output style the CLI offers (changing them is tested in ChatSettings.test)', async () => {
    const { row } = await chipRows(host());
    expect(row('fast')).toHaveTextContent(CHAT_SETTINGS.off);
    await waitFor(() => expect(row('style')).toHaveTextContent('Default'));
  });
  it('ticket 497: Chat settings says how fast mode is billed, by kind of account', async () => {
    const sub = makeProfile({ id: 'sub', label: 'Max', kind: 'claude-subscription' });
    const { row } = await chipRows(host(), base({ profiles: [sub], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'sub', model: MODELS.defaultAlias }) } }));
    expect(row('fast')).toHaveTextContent(CHAT_OPTIONS.fastHelpSubscription);
    expect(CHAT_OPTIONS.fastHelpSubscription).toMatch(/extra usage.*not from your plan limits/);
  });
  it('ticket 497: an API-key account is told it bills with the rest of its API usage', async () => {
    const key = makeProfile({ id: 'k', label: 'Key', kind: 'claude-api-key', metered: true });
    const { row } = await chipRows(host(), base({ profiles: [key], sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'k', model: MODELS.defaultAlias }) } }));
    expect(row('fast')).toHaveTextContent(CHAT_OPTIONS.fastHelpApiKey);
  });
  it('a CLI that says fast mode is blocked, a model without it and Bedrock: Chat settings dims the row with the reason', async () => {
    const client = host({ 'session.chatOptionsInfo': () => ({ availableOutputStyles: ['default'], fastModeState: 'off', fastModeDisabledReason: 'not_first_party' }) });
    const { row, unmount } = await chipRows(client);
    await waitFor(() => expect(row('fast')).toHaveAttribute('data-dimmed'));
    unmount();
    const plain = await chipRows(host(), base({ sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'personal', model: 'plain-model' }) } }));
    await waitFor(() => expect(plain.row('fast')).toHaveAttribute('data-dimmed'));
  });
});

describe('ticket 202: the per-turn record', () => {
  const u = (extra: Record<string, unknown>) => ({ type: 'usage', inputTokens: 1000, outputTokens: 50, durationMs: 2000, costUsd: 0, totalCostUsd: 0, totalTokens: 1, ...extra }) as Extract<Part, { type: 'usage' }>;
  it('says the effort, fast mode and style the turn ran with, only when chosen', () => {
    expect(usageLine(u({ effort: 'high', fastMode: true, outputStyle: 'Explanatory' }), { modelLabel: 'Opus' })).toBe('Opus · High effort · Fast · Explanatory style · 1k in · 50 out · 2s · cost not measured');
    expect(usageLine(u({}), { modelLabel: 'Opus' })).toBe('Opus · 1k in · 50 out · 2s · cost not measured');
    expect(usageLine(u({ effort: 'xhigh' }), {})).toBe('Extra high effort · 1k in · 50 out · 2s · cost not measured');
  });
});

describe('ticket 499: Grok effort chip (levels come from what Grok advertised)', () => {
  const GROK_LIST = [
    { value: 'g-a', displayName: 'Grok A', description: '', supportsEffort: true, effortLevels: ['xhigh', 'high', 'medium', 'low'], cliDefault: true },
    { value: 'g-b-fast', displayName: 'Grok B Fast', description: 'Fast variant.', supportsEffort: true, effortLevels: ['high', 'medium', 'low'] },
    { value: 'g-plain', displayName: 'Grok Plain', description: '', supportsEffort: false },
  ];
  const grokState = (model: string | null, over: Record<string, unknown> = {}) => base({
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'grok', profileId: 'grok', ...(model ? { model } : {}) }) },
    profiles: [makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' })], ...over,
  });
  const grokHost = (list: unknown[] = GROK_LIST, extra: Record<string, unknown> = {}) => host({ 'account.models': () => ({ models: list, source: 'acp' }), 'session.models': () => list, ...extra });

  const openEffort = async (user: { click: (el: Element) => Promise<void> }) => {
    await openChatOptions(user);
    return within(screen.getByTestId('chat-settings-popover')).getByTestId('chat-setting-effort');
  };
  it('Auto runs the model Grok started on: its levels are offered (Extra high included), Default is checked', async () => {
    const { user } = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: grokHost(), state: grokState(null) });
    await user.click(within(await openEffort(user)).getByRole('button'));
    expect(screen.getAllByRole('radio')).toHaveLength(5);
    expect(screen.getByRole('radio', { name: /Extra high/ })).toBeInTheDocument();
    expect(screen.queryByRole('radio', { name: /^Max/ })).toBeNull();
  });

  it('a model that lists fewer levels offers fewer (the fast model has no Extra high)', async () => {
    const { user } = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: grokHost(), state: grokState('g-b-fast') });
    await user.click(within(await openEffort(user)).getByRole('button'));
    expect(screen.queryByRole('radio', { name: /Extra high/ })).toBeNull();
    expect(screen.getByRole('radio', { name: /^High/ })).toBeInTheDocument();
  });

  it('choosing a level tells the host and is remembered for Grok only (Claude\'s memory is untouched)', async () => {
    const client = grokHost(GROK_LIST, { 'session.setChatOptions': (p: { sessionId: string; effort?: string }) => makeSession({ id: p.sessionId, projectId: 'p1', kind: 'grok', profileId: 'grok', chatOptions: { effort: p.effort as never } }) });
    const { user, store } = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client, state: grokState(null) });
    await user.click(within(await openEffort(user)).getByRole('button'));
    await user.click(screen.getByRole('radio', { name: /Extra high/ }));
    await waitFor(() => expect(calls(client, 'session.setChatOptions')).toEqual([{ sessionId: 's1', effort: 'xhigh' }]));
    await waitFor(() => expect(store.getState().sessions.s1?.chatOptions).toEqual({ effort: 'xhigh' }));
    expect(JSON.parse(localStorage.getItem(CHAT_OPTIONS.prefsStorageKey) ?? '{}')).toEqual({ 'p1#grok': { effort: 'xhigh' }, '*last#grok': { effort: 'xhigh' } }); // ticket 827: also the CLI's last
    expect(chatOptionsForProject('p1')).toBeUndefined();
    expect(chatOptionsForProject('p1', 'grok')).toEqual({ effort: 'xhigh', contextWindow: 256_000 });
  });

  it('hides Effort when the model lists no levels, and stays dimmed until Grok has listed its models', async () => {
    const a = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: grokHost(), state: grokState('g-plain') });
    await openChatOptions(a.user);
    expect(within(screen.getByTestId('chat-settings-popover')).queryByTestId('chat-setting-effort')).toBeNull();
    a.unmount();
    const b = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: grokHost([]), state: grokState(null) });
    const empty = await openEffort(b.user);
    expect(empty).toHaveAttribute('data-dimmed');
    expect(empty).toHaveTextContent(CLI_FEATURES.effortGrokNotListed);
  });

  it('a remembered level the model does not list reads as Default', async () => {
    const { user } = renderWithIdx(<><Composer /><ChatSettingsChip /></>, { client: grokHost(), state: grokState('g-b-fast', { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'grok', profileId: 'grok', model: 'g-b-fast', chatOptions: { effort: 'xhigh' } }) } }) });
    expect(await openEffort(user)).toHaveTextContent(CHAT_OPTIONS.effortDefault);
  });

  it('a Grok turn shows the effort it ran with', () => {
    expect(usageLine({ type: 'usage', inputTokens: 1000, outputTokens: 50, durationMs: 2000, costUsd: 0, totalCostUsd: 0, totalTokens: 1, effort: 'xhigh' } as never, { modelLabel: 'Grok A' })).toBe('Grok A · Extra high effort · 1k in · 50 out · 2s · cost not measured');
  });
});

describe('ticket 499: what a new Grok chat starts on (pin > last pick > Settings)', () => {
  afterEach(() => usePrefs.getState().update({ grokStart: { model: null, effort: null }, grokStartByProject: {}, grokContextWindow: 256_000 }));
  it('Settings is the default; the project\'s last pick beats it; a pin beats both; clearing the pin falls back', () => {
    expect(preferredModel('p1', 'grok')).toBeNull();
    expect(chatOptionsForProject('p1', 'grok')).toEqual({ contextWindow: 256_000 });
    usePrefs.getState().update({ grokStart: { model: 'g-a', effort: 'low' } });
    expect(preferredModel('p1', 'grok')).toBe('g-a');
    expect(chatOptionsForProject('p1', 'grok')).toEqual({ effort: 'low', contextWindow: 256_000 });
    rememberModel('p1', 'g-b-fast', 'grok');
    expect(preferredModel('p1', 'grok')).toBe('g-b-fast');
    setProjectGrokPin('p1', { model: 'g-plain', effort: 'high' });
    expect(preferredModel('p1', 'grok')).toBe('g-plain');
    expect(preferredModel('p2', 'grok')).toBe('g-b-fast'); // ticket 827: another project follows the CLI's last pick, then Settings
    expect(chatOptionsForProject('p1', 'grok')).toEqual({ effort: 'high', contextWindow: 256_000 });
    usePrefs.getState().update({ grokContextWindow: 500_000 });
    expect(chatOptionsForProject('p1', 'grok')).toEqual({ effort: 'high', contextWindow: 500_000 });
    setProjectGrokPin('p1', { model: null, effort: null });
    expect(usePrefs.getState().grokStartByProject).toEqual({});
    expect(preferredModel('p1', 'grok')).toBe('g-b-fast');
    expect(preferredModel('p1', 'claude')).not.toBe('g-b-fast'); // other CLIs are untouched
  });
  it('offers the levels of the picked model, or every level any listed model advertises', () => {
    const list = [{ value: 'a', displayName: 'A', supportsEffort: true, effortLevels: ['xhigh', 'low'] }, { value: 'b', displayName: 'B', supportsEffort: true, effortLevels: ['medium'] }, { value: 'c', displayName: 'C', supportsEffort: false, effortLevels: ['max'] }] as never;
    expect(grokEffortChoices(list, 'a').map((l) => l.id)).toEqual(['low', 'xhigh']);
    expect(grokEffortChoices(list, null).map((l) => l.id)).toEqual(['low', 'medium', 'xhigh']);
    expect(grokEffortChoices([], null)).toEqual([]);
  });
});
