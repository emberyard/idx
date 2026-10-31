import { DANGER_DIALOGS } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { PermissionMode } from '../host/rpc';
import { SettingsView } from '../settings/SettingsView';
import { createActions } from '../store/actions';
import { TRUST_LEVELS, trustLevelMode, trustLevelOfMode } from '#config';
import { bypassConfirmed, globalTrust, modeForProject, pickMode, rememberMode, setGlobalTrust, setProjectTrust } from '../store/modes';
import { createIdxStore } from '../store/store';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DEFAULT_PREFS, sanitizePrefs, usePrefs } from '../theme/prefs';
import { ModePicker } from './Pickers';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests.
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

const chatState = (mode: PermissionMode = 'ask') => ({
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', permissionMode: mode }) },
  profiles: [makeProfile({ id: 'personal' })],
  draft: { model: null, mode, profileId: 'personal' },
});

describe('Always use Bypass (IDX-26)', () => {
  it('is off by default and only a literal true turns it on', () => {
    expect(DEFAULT_PREFS.alwaysBypass).toBe(false);
    expect(sanitizePrefs({ alwaysBypass: 'yes' }).alwaysBypass).toBe(false);
    expect(sanitizePrefs({ alwaysBypass: true }).alwaysBypass).toBe(true);
  });

  it('default resolution: off = project memory → last used → Settings default; on = Bypass, memory ignored and not written', () => {
    usePrefs.getState().update({ defaultMode: 'plan', modeByProject: { p1: 'accept-edits' }, lastMode: 'auto' });
    expect(modeForProject('p1')).toBe('accept-edits');
    expect(modeForProject('p2')).toBe('auto');
    usePrefs.getState().update({ alwaysBypass: true });
    expect(modeForProject('p1')).toBe('bypass');
    expect(modeForProject('p2')).toBe('bypass');
    expect(modeForProject(null)).toBe('bypass');
    rememberMode('p1', 'dont-ask');
    expect(usePrefs.getState().modeByProject).toEqual({ p1: 'accept-edits' });
    usePrefs.getState().update({ alwaysBypass: false });
    expect(modeForProject('p1')).toBe('accept-edits'); // switching it off returns to the memory from before
  });

  it('every new session starts in Bypass: ⌘T after switching one session to Ask, New chat, opening a project, Home', async () => {
    usePrefs.getState().update({ alwaysBypass: true, modeByProject: { p1: 'plan' } });
    const client = createFakeHost({
      'session.create': (p) => makeSession({ id: 's2', projectId: p.projectId, permissionMode: p.permissionMode }),
      'session.quickStart': (p) => ({ project: makeProject({ id: 'c1', kind: 'sandbox' }), session: makeSession({ id: 's3', projectId: 'c1', permissionMode: p.permissionMode }) }),
      'project.open': () => makeProject({ id: 'p1', kind: 'repo' }),
    });
    const store = createIdxStore('w1', { ...chatState('bypass'), boot: { status: 'ready', error: null } });
    const actions = createActions(client, store);
    await actions.setMode('ask'); // this session only
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'ask' } });
    expect(store.getState().draft.mode).toBe('bypass');
    await actions.newSession();
    expect(store.getState().draft.mode).toBe('bypass');
    await actions.send({ text: 'hi', attachments: [], mode: 'send' });
    expect(client.calls.find((c) => c.method === 'session.create')?.params).toMatchObject({ permissionMode: 'bypass' });
    await actions.newChat('first prompt');
    expect(client.calls.find((c) => c.method === 'session.quickStart')?.params).toMatchObject({ permissionMode: 'bypass' });
    await actions.openProject('p1');
    expect(store.getState().draft.mode).toBe('bypass');
    await actions.newChat();
    expect(store.getState().draft.mode).toBe('bypass');
    expect(usePrefs.getState().modeByProject).toEqual({ p1: 'plan' });
    actions.dispose();
  });

  it('the composer chip skips the Bypass confirm and stays red; it still switches a single session', async () => {
    usePrefs.getState().update({ alwaysBypass: true });
    const { user, client, store } = renderWithIdx(<ModePicker />, { state: chatState('ask') });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Bypass/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'bypass' } });
    store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, permissionMode: 'bypass' } } }));
    const chip = await screen.findByRole('button', { name: 'Mode: Bypass' });
    expect(chip).toHaveClass('text-error-foreground');
  });

  it('Settings ▸ Trust & permissions: the first Full access shows the one-time sheet (Cancel keeps it off); later switches apply directly', async () => {
    usePrefs.getState().update({ defaultMode: 'ask' });
    const { user, store } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'permissions', draft: { model: null, mode: 'ask', profileId: null } } });
    expect(screen.getByRole('heading', { name: 'Trust & permissions' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Default permission mode: Ask first' })).toBeInTheDocument();
    const group = screen.getByRole('tablist', { name: 'Trust level' });
    expect(within(group).getByRole('tab', { name: 'Ask first' })).toHaveAttribute('aria-selected', 'true');

    await user.click(within(group).getByRole('tab', { name: 'Bypass' }));
    const sheet = screen.getByRole('dialog', { name: /Turn on Bypass for every project\?/ });
    expect(sheet).toHaveTextContent('without asking');
    expect(sheet).toHaveTextContent('folders you trust');
    expect(within(sheet).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(within(sheet).getByRole('button', { name: 'Cancel' }));
    expect(usePrefs.getState().alwaysBypass).toBe(false);

    await user.click(within(group).getByRole('tab', { name: 'Bypass' }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: DANGER_DIALOGS.bypass.confirm }));
    expect(usePrefs.getState()).toMatchObject({ alwaysBypass: true, alwaysBypassIntroduced: true });
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}')).not.toHaveProperty('alwaysBypass'); // ticket 412: the host holds it, not localStorage
    store.setState((s) => ({ draft: { ...s.draft, mode: modeForProject(s.activeProjectId) } }));
    expect(store.getState().draft.mode).toBe('bypass');

    await user.click(within(group).getByRole('tab', { name: 'Accept edits' }));
    expect(usePrefs.getState()).toMatchObject({ alwaysBypass: false, defaultMode: 'accept-edits' });
    await user.click(within(group).getByRole('tab', { name: 'Bypass' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(usePrefs.getState().alwaysBypass).toBe(true);
  });

  it('with it on, picking Bypass as the Settings default skips the confirm too', async () => {
    usePrefs.getState().update({ alwaysBypass: true, defaultMode: 'ask' });
    const { user } = renderWithIdx(<SettingsView />, { state: { view: 'settings', settingsSection: 'permissions' } });
    await user.click(screen.getByRole('button', { name: 'Default permission mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Bypass/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(usePrefs.getState().defaultMode).toBe('bypass');
  });
});

describe('Trust levels (ticket 169)', () => {
  it('map to the CLI modes and a fresh install is Balanced', () => {
    expect(DEFAULT_PREFS.defaultMode).toBe('accept-edits');
    expect(trustLevelMode('careful')).toBe('ask');
    expect(trustLevelMode('balanced')).toBe('accept-edits');
    expect(trustLevelMode('full')).toBe('bypass');
    expect(trustLevelOfMode('plan')).toBeNull();
    expect(TRUST_LEVELS.balanced).toMatchObject({ claude: 'acceptEdits', gemini: 'auto_edit' });
    expect(TRUST_LEVELS.full.claude).toBe('bypassPermissions');
  });

  it('a project level beats Full access and every remembered mode, and persists across a reload', () => {
    usePrefs.getState().update({ alwaysBypass: true, modeByProject: { p1: 'plan' } });
    setProjectTrust('p1', 'careful');
    expect(modeForProject('p1')).toBe('ask');
    expect(modeForProject('p2')).toBe('bypass');
    expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}')).not.toHaveProperty('trustByProject'); // ticket 412: the host holds it
    expect(usePrefs.getState().trustByProject).toEqual({ p1: 'careful' });
    expect(usePrefs.getState().modeByProject.p1).toBeUndefined(); // a deliberate project pick replaces the old memory
    setProjectTrust('p1', null);
    expect(modeForProject('p1')).toBe('bypass');
  });

  it('a project set to Full access needs no further Bypass confirm; junk trust values are dropped', () => {
    setProjectTrust('p1', 'full');
    expect(bypassConfirmed('p1')).toBe(true);
    expect(sanitizePrefs({ trustByProject: { a: 'full', b: 'root', c: 5 } }).trustByProject).toEqual({ a: 'full' });
  });

  it('Remember for this project: on, a composer pick becomes the project default and drops an older level; off, it stays with the chat', () => {
    setProjectTrust('p1', 'full');
    usePrefs.getState().update({ rememberModeChoice: false });
    pickMode('p1', 'plan');
    expect(usePrefs.getState()).toMatchObject({ modeByProject: {}, trustByProject: { p1: 'full' } });
    usePrefs.getState().update({ rememberModeChoice: true });
    pickMode('p1', 'plan');
    expect(usePrefs.getState()).toMatchObject({ modeByProject: { p1: 'plan' }, trustByProject: {} });
    expect(modeForProject('p1')).toBe('plan');
  });

  it('setGlobalTrust: Full is Always use Bypass; the other two set the default mode', () => {
    setGlobalTrust('full');
    expect(globalTrust()).toBe('full');
    setGlobalTrust('careful');
    expect(usePrefs.getState()).toMatchObject({ alwaysBypass: false, defaultMode: 'ask' });
    expect(globalTrust()).toBe('careful');
  });
});
