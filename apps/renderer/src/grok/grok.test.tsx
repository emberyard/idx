import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GROK_CLI, GROK_CONTEXT, GROK_ERRORS, GROK_START, MODELS, PERMISSION_MODE_IDS, grokPermissionModes } from '#config';
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import type { GrokCheck } from '../host/rpc';
import { cliNotFound } from '../host/client';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { createIdxStore } from '../store/store';
import { createActions } from '../store/actions';
import { agentOf, modeForProject, modeKey, rememberMode } from '../store/modes';
import { usePrefs } from '../theme/prefs';
import { buildModelMenu, chipModel } from '../composer/models';
import { CLI_PATH } from '#config';
import { GrokClaudeSetupRow, GrokStartRows, grokStatusLine } from '../settings/GrokCliPath';
import { placeMenu } from '../shell/placeMenu';
import { findMenuEntry } from '../ui';
import { rememberGrokModels } from '../store/grokStart';

import { GrokSetupNotice } from './GrokSetupNotice';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

const grok = makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' });
const claude = makeProfile();
const withGrok = { profiles: [claude, grok], draft: { model: null, mode: 'ask' as const, profileId: 'grok' } };
const found: GrokCheck = { found: true, path: '/Users/me/.grok/bin/grok', source: 'common', version: '0.2.99', auth: 'login', tried: [] };
const missing: GrokCheck = { found: false, auth: 'none', tried: ['/Users/me/.grok/bin/grok'], error: GROK_CLI.notFoundMessage };

describe('Grok setup notice', () => {
  it('missing: shows the install command as text and copies it; never runs it', async () => {
    const { user, store } = renderWithIdx(<GrokSetupNotice kind="missing" check={missing} />, { client: createFakeHost({}), state: withGrok });
    const notice = screen.getByTestId('grok-setup-notice');
    expect(within(notice).getByTestId('grok-install-command')).toHaveTextContent(GROK_CLI.installCommand);
    expect(notice).toHaveTextContent('telemetry and trace upload off');
    await user.click(within(notice).getByRole('button', { name: 'Copy install command' }));
    expect(await navigator.clipboard.readText()).toBe(GROK_CLI.installCommand);
    await user.click(within(notice).getByRole('button', { name: 'Set path in Settings' }));
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'profiles' });
  });

  it('signed out: tells the user to run `grok` once in a terminal and offers only a retry (no sign-in button)', async () => {
    const retry = vi.fn();
    const { user } = renderWithIdx(<GrokSetupNotice kind="signed-out" retryLabel="I signed in, try again" onRetry={retry} />, { client: createFakeHost({}), state: withGrok });
    const notice = screen.getByTestId('grok-setup-notice');
    expect(notice).toHaveTextContent('run `grok` once and sign in there');
    expect(within(notice).queryByRole('button', { name: /sign in with|log ?in/i })).toBeNull();
    await user.click(within(notice).getByRole('button', { name: 'I signed in, try again' }));
    expect(retry).toHaveBeenCalledOnce();
  });
});

describe('Grok in the store and pickers', () => {
  it('a Grok draft creates a Grok session with the Grok account', async () => {
    const client = createFakeHost({ 'session.create': (p) => makeSession({ id: 'g1', projectId: p.projectId, kind: p.kind, profileId: p.profileId }) });
    const store = createIdxStore('w1', { ...withGrok, activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } });
    const actions = createActions(client, store);
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(client.calls.find((c) => c.method === 'session.create')?.params).toMatchObject({ profileId: 'grok', kind: 'grok' });
    actions.dispose();
  });

  it('the missing CLI error from the host becomes the Grok notice, not the Claude one', async () => {
    const err = new RpcError(RpcErrorCode.GrokNotFound, GROK_CLI.notFoundMessage, missing);
    expect(cliNotFound(err)).toBe('grok');
    const client = createFakeHost({ 'session.create': () => { throw err; } });
    const store = createIdxStore('w1', { ...withGrok, activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) } });
    const actions = createActions(client, store);
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    await waitFor(() => expect(store.getState().claudeNotice).toMatchObject({ cli: 'grok' }));
    actions.dispose();
  });

  it('modes: Grok offers Ask, Accept edits, Plan only, Auto and Bypass (no Don\'t ask), remembered apart from the others', () => {
    expect(grokPermissionModes()).toEqual(PERMISSION_MODE_IDS.filter((m) => m !== 'dont-ask'));
    rememberMode('pg', 'auto', 'grok');
    rememberMode('pg', 'plan', 'claude');
    expect(modeForProject('pg', 'grok')).toBe('auto');
    expect(modeForProject('pg', 'claude')).toBe('plan');
    expect(usePrefs.getState().modeByProject[modeKey('pg', 'grok')]).toBe('auto');
    expect(agentOf('grok')).toBe('grok');
  });

  it('models: the Auto row is Grok\'s own pick, the rest is exactly what the CLI listed', () => {
    const menu = buildModelMenu([{ value: 'm-a', displayName: 'Model A', description: '', supportsAutoMode: false }, { value: 'm-b', displayName: 'Model B', description: '', supportsAutoMode: false }] as never, 'grok');
    expect(menu).toMatchObject({ providerLabel: 'Grok', auto: { label: MODELS.autoLabel, description: 'Grok uses its own default model' } });
    expect(menu.rows.map((r) => r.value)).toEqual(['m-a', 'm-b']);
    expect(chipModel({ sessions: { s: { kind: 'grok' } }, draft: { model: null }, activeProjectId: 'p', activeSessionByProject: { p: 's' } } as never)).toBe(menu.auto.value);
  });

  it('settings line says what will run and how it is signed in', () => {
    expect(grokStatusLine(found)).toBe('Grok 0.2.99 at /Users/me/.grok/bin/grok (from a standard install location) · a saved Grok login was found');
    expect(grokStatusLine(missing)).toBe(CLI_PATH.missingHere);
    expect(GROK_CLI.notFoundMessage).toContain(GROK_CLI.installCommand);
    expect(GROK_ERRORS.not_signed_in).toContain('grok');
  });

  it('Settings: "Use my Claude Code setup in Grok chats" is off by default and saves when switched on', async () => {
    let saved: Record<string, unknown> | null = null;
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0 }), 'settings.set': (p) => { saved = p as Record<string, unknown>; return { sandboxCleanupDays: 0, grokUseClaudeSetup: true }; } });
    const { user } = renderWithIdx(<GrokClaudeSetupRow />, { client, state: withGrok });
    const box = await screen.findByRole('switch', { name: GROK_CLI.claudeSetupLabel });
    await waitFor(() => expect(box).not.toBeDisabled());
    expect(box).not.toBeChecked();
    await user.click(within(box.closest('[data-settings-row]') as HTMLElement).getByRole('button', { name: 'More' })); // ticket 1165: the hint sits behind the row's More
    expect(screen.getByText(/26,000 instead of 39,000/)).toBeInTheDocument();
    await user.click(box);
    await waitFor(() => expect(saved).toEqual({ grokUseClaudeSetup: true }));
  });
});

describe('ticket 499: Grok start defaults (Settings) and the project pin', () => {
  const LIST = [
    { value: 'g-a', displayName: 'Grok A', supportsEffort: true, effortLevels: ['xhigh', 'high', 'low'] },
    { value: 'g-b', displayName: 'Grok B Fast', supportsEffort: true, effortLevels: ['high', 'low'] },
  ];
  it('Settings offers the models Grok last listed and the levels of the picked one; the choice is a pref', async () => {
    usePrefs.getState().update({ grokStart: { model: null, effort: null }, grokStartByProject: {} });
    const client = createFakeHost({ 'account.models': () => ({ models: LIST, source: 'acp' }) } as never);
    const { user } = renderWithIdx(<GrokStartRows />, { client, state: withGrok });
    await user.click(await screen.findByRole('button', { name: `${GROK_START.modelLabel}: ${GROK_START.cliDefault}` }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Grok B Fast/ }));
    expect(usePrefs.getState().grokStart.model).toBe('g-b');
    await user.click(screen.getByRole('button', { name: `${GROK_START.effortLabel}: ${GROK_START.cliDefault}` }));
    expect(screen.queryByRole('menuitemcheckbox', { name: /Extra high/ })).toBeNull(); // g-b lists no xhigh
    await user.click(screen.getByRole('menuitemcheckbox', { name: /^Low/ }));
    expect(usePrefs.getState().grokStart).toEqual({ model: 'g-b', effort: 'low' });
  });

  it('IDX-557: Context window offers 256k and 500k and stores the pick', async () => {
    usePrefs.getState().update({ grokContextWindow: 256_000 });
    const client = createFakeHost({ 'account.models': () => ({ models: [], source: 'none' }) } as never);
    const { user } = renderWithIdx(<GrokStartRows />, { client, state: withGrok });
    await user.click(await screen.findByRole('button', { name: `${GROK_CONTEXT.settingLabel}: 256k` }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: '500k' }));
    expect(usePrefs.getState().grokContextWindow).toBe(500_000);
  });

  it('Settings before Grok has run says so instead of offering a made-up list', async () => {
    const client = createFakeHost({ 'account.models': () => ({ models: [], source: 'none' }) } as never);
    const { user } = renderWithIdx(<GrokStartRows />, { client, state: withGrok });
    const modelRow = await waitFor(() => { const r = document.querySelector<HTMLElement>('[data-setting-key="grokStart.model"]'); expect(r).not.toBeNull(); return r!; });
    await user.click(within(modelRow).getByRole('button', { name: 'More' })); // ticket 1165: the note sits behind the row's More
    expect((await screen.findAllByText(GROK_START.notListed)).length).toBeGreaterThan(0);
  });

  it('project menu: pin a model and an effort for this project, or follow Settings', () => {
    usePrefs.getState().update({ grokStart: { model: null, effort: null }, grokStartByProject: {} });
    rememberGrokModels(LIST as never);
    const p = makeProject({ id: 'p1', kind: 'repo' });
    const store = createIdxStore('w1', { projects: { p1: p } });
    // ticket 639: under Project settings ▸; Model ▸ and Effort ▸ each have their own Follow Settings (one list showed it twice).
    const menu = placeMenu(p, createActions(createFakeHost({}), store), { rename: () => undefined, openIn: () => [] });
    const entry = findMenuEntry(menu, 'grok-start')!;
    expect(entry.label).toBe(GROK_START.menuLabel);
    const rows = (id: string) => (findMenuEntry(menu, id)?.submenu ?? []).flatMap((e) => (e.kind === 'item' ? [e.label] : []));
    expect(rows('grok-start-model').filter((l) => l === GROK_START.followSettings)).toHaveLength(1);
    expect(rows('grok-start-effort').filter((l) => l === GROK_START.followSettings)).toHaveLength(1);
    findMenuEntry(menu, 'grok-start-model-g-a')?.onSelect();
    findMenuEntry(menu, 'grok-start-effort-xhigh')?.onSelect();
    expect(usePrefs.getState().grokStartByProject).toEqual({ p1: { model: 'g-a', effort: 'xhigh' } });
    findMenuEntry(menu, 'grok-start-model-follow')?.onSelect();
    findMenuEntry(menu, 'grok-start-effort-follow')?.onSelect();
    expect(usePrefs.getState().grokStartByProject).toEqual({});
  });

  it('a new Grok draft starts on the pin: model and effort come from the project', () => {
    usePrefs.getState().update({ newChatCli: 'grok', grokStart: { model: 'g-a', effort: 'low' }, grokStartByProject: { p1: { model: 'g-b', effort: 'high' } } });
    const client = createFakeHost({});
    const store = createIdxStore('w1', { ...withGrok, activeProjectId: 'p1', windowProjectIds: ['p1'], dedicatedProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) } });
    const actions = createActions(client, store);
    void actions.newChat();
    expect(store.getState().draft).toMatchObject({ profileId: 'grok', model: 'g-b', chatOptions: { effort: 'high', contextWindow: 256_000 } });
  });
});
