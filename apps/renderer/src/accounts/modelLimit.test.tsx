import { act, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { LIMIT_REACHED } from '#config';
import type { AccountUsage, Message, ModelInfo } from '../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { createFakeHost } from '../test/fakeHost';
import { renderWithIdx } from '../test/render';
import { usePrefs, DEFAULT_PREFS } from '../theme/prefs';
import { LimitReached } from './LimitReached';
import { chatReach, isLimitText, nameFromText, reachFromUsage } from './limit';
import { cappedScopes, continueTargets } from './modelLimit';
import { useAccountMeta } from './meta';
import { AgentsBlock } from '../agentruns/AgentsBlock';
import { useChatActionOps } from '../chat/useChatActionOps';
import { ToastViewport } from '../ui/Toast';

// ticket 1661: the exact sentence the CLI printed on 5 Dec 2026.
const FABLE = "You've hit your Fable limit · resets Dec 11 at 3:30am (Asia/Calcutta). Switch to another model, or manage usage credits at https://claude.ai/settings/usage?from=cc_cli_limit_message, to continue.";
const C = LIMIT_REACHED.copy;
const HOUR = 3_600_000;
const personal = makeProfile({ id: 'personal', label: 'Personal', kind: 'claude-default' });
const model = (value: string, displayName: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName, ...extra });
const MODELS_LIST: ModelInfo[] = [
  model('default', 'Default', { isDefault: true }),
  model('fable', 'Fable', { resolvedModel: 'claude-fable-5' }),
  model('opus', 'Opus', { resolvedModel: 'claude-opus-5' }),
  model('sonnet', 'Sonnet', { resolvedModel: 'claude-sonnet-5' }),
  model('haiku', 'Haiku', { resolvedModel: 'claude-haiku-5' }),
];
const usage = (windows: AccountUsage['windows']): AccountUsage => ({ accountId: 'personal', windows, updatedAt: Date.now() });
const fableUsage = (resetsAt: number) => usage([
  { id: 'seven_day', percent: 52, status: 'allowed', resetsAt },
  { id: 'seven_day_model_fable', percent: 100, status: 'rejected', resetsAt },
]);
const notice = (title: string, resetsAt: number, detail?: string): Message => makeMessage({ id: 'l1', sessionId: 's1', role: 'system', ts: 3, parts: [{ type: 'notice', kind: 'limit', title, ...(detail ? { detail } : {}), limitStatus: 'rejected', tone: 'warning', resetsAt }] });
const base = (messages: Message[] = [], sessionModel = 'fable') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'finance', kind: 'repo', path: '/Users/r/finance' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'personal', providerSessionId: 'prov', model: sessionModel, status: 'error' }) },
  profiles: [personal], models: MODELS_LIST, modelsAccount: 'personal',
  messages: { s1: [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('refactor the parser')] }), ...messages] },
});
const setUsage = (u: AccountUsage) => act(() => useAccountMeta.setState((s) => ({ usage: { ...s.usage, [u.accountId]: u } })));

beforeEach(() => {
  act(() => { useAccountMeta.setState({ usage: {}, details: {}, loaded: true }); usePrefs.getState().update({ ...DEFAULT_PREFS }); });
});

describe('ticket 1661: recognising a cap on one model', () => {
  it('the CLI sentence is a limit, names Fable, and is not a refusal when it is only prose', () => {
    expect(isLimitText(FABLE)).toBe(true);
    expect(nameFromText(FABLE)).toBe('Fable');
    expect(isLimitText('Fable has a weekly limit of its own, so long jobs may hit it before the others do.')).toBe(false);
    expect(isLimitText(`Notes:\n${FABLE}\n${'It means the model is capped. '.repeat(30)}`)).toBe(false);
  });
  it('the all-models window with room plus the Fable window rejected binds only a chat on Fable', () => {
    const at = Date.now() + 6 * 24 * HOUR;
    expect(reachFromUsage(fableUsage(at), Date.now(), 'claude-fable-5')).toMatchObject({ name: 'Fable', model: 'Fable', resetsAt: at });
    expect(reachFromUsage(fableUsage(at), Date.now(), 'opus')).toBeNull();
  });
  it('a stored notice records the model and the reset; a chat moved to another model is no longer stopped by it', () => {
    const at = Date.now() + 6 * 24 * HOUR;
    const n = [notice('Fable limit reached', at, FABLE)];
    expect(chatReach(undefined, n, Date.now(), 'fable', 'personal')).toMatchObject({ name: 'Fable', model: 'Fable', resetsAt: at });
    expect(chatReach(undefined, n, Date.now(), 'default', 'personal')).toMatchObject({ model: 'Fable' });
    expect(chatReach(undefined, n, Date.now(), 'opus', 'personal')).toBeNull();
  });
});

describe('ticket 1661: Continue on another model', () => {
  const at = Date.now() + 6 * 24 * HOUR;
  it('lists only the same account\'s models that are not capped, never the Default row', () => {
    const capped = cappedScopes(fableUsage(at), Date.now(), 'Fable');
    expect(capped).toEqual({ whole: false, scopes: ['fable'] });
    expect(continueTargets(MODELS_LIST, capped).map((t) => t.value)).toEqual(['opus', 'sonnet', 'haiku']);
    const two = cappedScopes(usage([{ id: 'seven_day_model_fable', percent: 100, status: 'rejected', resetsAt: at }, { id: 'seven_day_opus', percent: 100, status: 'rejected', resetsAt: at }]), Date.now(), 'Fable');
    expect(continueTargets(MODELS_LIST, two).map((t) => t.value)).toEqual(['sonnet', 'haiku']);
    // the whole account is capped: nothing to continue on
    expect(continueTargets(MODELS_LIST, cappedScopes(usage([{ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: at }]), Date.now(), 'Fable'))).toEqual([]);
  });
  it('the card is amber-calm, names the model and the reset, says it is the same weekly pool, and sends nothing by itself', async () => {
    setUsage(fableUsage(at));
    const client = createFakeHost({ 'account.models': () => ({ models: MODELS_LIST, source: 'none' }) as never });
    const { user } = renderWithIdx(<LimitReached sessionId="s1" />, { client, state: base([notice('Fable limit reached', at, FABLE)]) });
    await screen.findByTestId('limit-continue-on');
    expect(screen.getByTestId('limit-title').textContent).toBe('Fable limit reached');
    expect(screen.getByTestId('limit-line').textContent).toMatch(/^Claude · Personal\. Resets /);
    expect(screen.getByTestId('limit-model-note')).toHaveTextContent(C.samePool);
    // Ticket 2032: the first is the button, the others are in the card's menu.
    expect(screen.getByTestId('limit-continue-on')).toHaveAttribute('data-model', 'opus');
    await user.click(screen.getByTestId('limit-more'));
    expect(screen.getAllByRole('menuitem', { name: /^Continue on / }).map((m) => m.textContent)).toEqual([C.continueOn('Sonnet'), C.continueOn('Haiku')]);
    expect(screen.getByTestId('limit-banner').className).not.toMatch(/error|destructive|red/);
    expect(client.calls.some((c) => c.method === 'session.setModel' || c.method === 'session.send')).toBe(false);
  });
  it('one press sets the chat\'s model and then sends Continue once', async () => {
    setUsage(fableUsage(at));
    const client = createFakeHost({ 'account.models': () => ({ models: MODELS_LIST, source: 'none' }) as never });
    const { user } = renderWithIdx(<LimitReached sessionId="s1" />, { client, state: base([notice('Fable limit reached', at, FABLE)]) });
    await screen.findByTestId('limit-continue-on');
    await user.click(screen.getByRole('button', { name: C.continueOn('Opus') }));
    await waitFor(() => expect(client.calls.filter((c) => c.method === 'session.send')).toHaveLength(1));
    const methods = client.calls.map((c) => c.method).filter((m) => m === 'session.setModel' || m === 'session.send');
    expect(methods).toEqual(['session.setModel', 'session.send']);
    expect(client.calls.find((c) => c.method === 'session.setModel')?.params).toEqual({ sessionId: 's1', model: 'opus' });
  });
  it('no offer when the whole account is at its limit', async () => {
    setUsage(usage([{ id: 'seven_day', percent: 100, status: 'rejected', resetsAt: at }]));
    const client = createFakeHost({ 'account.models': () => ({ models: MODELS_LIST, source: 'none' }) as never });
    renderWithIdx(<LimitReached sessionId="s1" />, { client, state: base() });
    expect(await screen.findByTestId('limit-banner')).toBeInTheDocument();
    expect(screen.queryByTestId('limit-continue-on')).toBeNull();
  });
});

describe('ticket 1661: a sub-agent that died on the model cap', () => {
  it('reads as Stopped at the Fable limit, not Failed (no per-task retry exists, so no button)', () => {
    const call = { id: 'toolu_A', name: 'Agent', input: { description: 'Sweep', subagent_type: 'Explore' }, output: `Agent terminated early due to an API error: ${FABLE}`, isError: true };
    const item = { kind: 'agent', id: 'agent:toolu_A', call, task: null, steps: [], live: false } as never;
    const { container } = renderWithIdx(<AgentsBlock sessionId="s1" items={[item]} />, { state: base() });
    expect(container.querySelector('[data-run-row]')).toHaveAttribute('data-run-state', 'stopped');
    expect(container.querySelector('[data-run-line]')).toHaveTextContent('Stopped at the Fable limit');
    expect(container.textContent).not.toContain('Failed');
  });
});

describe('ticket 1661: Show terminal on a chat whose model is at its cap', () => {
  const at = Date.now() + 6 * 24 * HOUR;
  function Probe() {
    const ops = useChatActionOps({ confirm: (run) => run() });
    return <button type="button" onClick={() => ops('s1', { rename: () => undefined }).showTerminal()}>open</button>;
  }
  it('makes the same offer first; Continue sets the model, then the terminal opens', async () => {
    setUsage(fableUsage(at));
    const client = createFakeHost({ 'account.models': () => ({ models: MODELS_LIST, source: 'none' }) as never });
    const { user, store } = renderWithIdx(<><Probe /><ToastViewport /></>, { client, state: base([notice('Fable limit reached', at, FABLE)]) });
    await user.click(screen.getByRole('button', { name: 'open' }));
    await user.click(await screen.findByRole('button', { name: C.continueOn('Opus') }));
    await waitFor(() => expect(client.calls.some((c) => c.method === 'session.setModel')).toBe(true));
    expect(client.calls.find((c) => c.method === 'session.setModel')?.params).toEqual({ sessionId: 's1', model: 'opus' });
    await waitFor(() => expect(store.getState().terminals.p1?.some((t) => t.launch?.type === 'claude-handoff')).toBe(true));
  });
  it('Open anyway opens it without changing the model; a chat that is not capped opens at once', async () => {
    setUsage(fableUsage(at));
    const client = createFakeHost({ 'account.models': () => ({ models: MODELS_LIST, source: 'none' }) as never });
    const { user, store } = renderWithIdx(<><Probe /><ToastViewport /></>, { client, state: base([notice('Fable limit reached', at, FABLE)]) });
    await user.click(screen.getByRole('button', { name: 'open' }));
    await user.click(await screen.findByRole('button', { name: C.terminalAnyway }));
    await waitFor(() => expect(store.getState().terminals.p1?.length).toBe(1));
    expect(client.calls.some((c) => c.method === 'session.setModel')).toBe(false);
  });
  it('a chat on a model that is not capped opens the terminal at once', async () => {
    setUsage(fableUsage(at));
    const client = createFakeHost({ 'account.models': () => ({ models: MODELS_LIST, source: 'none' }) as never });
    const { user, store } = renderWithIdx(<Probe />, { client, state: base([], 'opus') });
    await user.click(screen.getByRole('button', { name: 'open' }));
    await waitFor(() => expect(store.getState().terminals.p1?.length).toBe(1));
  });
});
