import { screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { GROK_CLI, GROK_ERRORS, PERMISSION_MODE_IDS, grokPermissionModes } from '#config';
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
import { GrokClaudeSetupRow, grokStatusLine } from '../settings/GrokCliPath';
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
    expect(store.getState()).toMatchObject({ view: 'settings', settingsSection: 'general' });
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
    expect(menu).toMatchObject({ providerLabel: 'Grok', auto: { label: 'Auto', description: 'Grok uses its own default model' } });
    expect(menu.rows.map((r) => r.value)).toEqual(['m-a', 'm-b']);
    expect(chipModel({ sessions: { s: { kind: 'grok' } }, draft: { model: null }, activeProjectId: 'p', activeSessionByProject: { p: 's' } } as never)).toBe(menu.auto.value);
  });

  it('settings line says what will run and how it is signed in', () => {
    expect(grokStatusLine(found)).toBe('Grok 0.2.99 at /Users/me/.grok/bin/grok (from a standard install location) · a saved Grok login was found');
    expect(grokStatusLine(missing)).toContain(GROK_CLI.installCommand);
    expect(GROK_ERRORS.not_signed_in).toContain('grok');
  });

  it('Settings: "Use my Claude Code setup in Grok chats" is off by default and saves when switched on', async () => {
    let saved: Record<string, unknown> | null = null;
    const client = createFakeHost({ 'settings.get': () => ({ sandboxCleanupDays: 0 }), 'settings.set': (p) => { saved = p as Record<string, unknown>; return { sandboxCleanupDays: 0, grokUseClaudeSetup: true }; } });
    const { user } = renderWithIdx(<GrokClaudeSetupRow />, { client, state: withGrok });
    const box = await screen.findByRole('checkbox', { name: GROK_CLI.claudeSetupLabel });
    await waitFor(() => expect(box).not.toBeDisabled());
    expect(box).not.toBeChecked();
    expect(screen.getByText(/26,000 instead of 39,000/)).toBeInTheDocument();
    await user.click(box);
    await waitFor(() => expect(saved).toEqual({ grokUseClaudeSetup: true }));
  });
});
