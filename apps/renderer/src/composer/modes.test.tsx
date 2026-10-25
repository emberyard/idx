import { DANGER_DIALOGS, MENU_DANGER, PERMISSION_MODES } from '#config';
import { screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { createActions } from '../store/actions';
import { createIdxStore } from '../store/store';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs, sanitizePrefs, DEFAULT_PREFS } from '../theme/prefs';
import { ModePicker } from './Pickers';

const state = (sessionMode?: 'ask' | 'bypass') => ({
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1' }) },
  activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', ...(sessionMode ? { permissionMode: sessionMode } : {}) }) },
  profiles: [makeProfile({ id: 'personal' })],
  draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
});

describe('permission mode picker (IDX-12)', () => {
  it('lists every SDK mode in order with its one-line description; Bypass is destructive', async () => {
    const { user } = renderWithIdx(<ModePicker />, { state: state() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.map((i) => i.textContent)).toEqual(PERMISSION_MODES.map((m) => `${m.label}${m.description}${m.dangerous ? `. ${MENU_DANGER.bypass}` : ''}`));
    expect(items.map((i) => within(i).getByText(PERMISSION_MODES[items.indexOf(i)]!.label).textContent))
      .toEqual(['Ask first', 'Accept edits', 'Auto', "Don't ask", 'Plan only', 'Bypass']);
    expect(items[5]).toHaveClass('text-error-foreground');
    expect(items.slice(0, 5).some((i) => i.classList.contains('text-error-foreground'))).toBe(false);
    expect(items.some((i) => /⌘|⇧|⌥/.test(i.textContent ?? ''))).toBe(false); // no keyboard shortcut on any mode
  });

  it('a non-dangerous mode switches the live session at once and is remembered for the project', async () => {
    const { user, client } = renderWithIdx(<ModePicker />, { state: state() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Accept edits/ }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'accept-edits' } });
    expect(usePrefs.getState().modeByProject).toEqual({ p1: 'accept-edits' });
  });

  it('Bypass asks once per project: cancel does nothing, confirm switches; the next time it switches straight away', async () => {
    const { user, client, store } = renderWithIdx(<ModePicker />, { state: state() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Bypass/ }));
    const dialog = screen.getByRole('dialog', { name: DANGER_DIALOGS.bypass.title(DANGER_DIALOGS.bypass.scope.thisProject) });
    expect(dialog).toHaveTextContent(DANGER_DIALOGS.bypass.body);
    expect(within(dialog).getByRole('button', { name: 'Cancel' })).toHaveFocus();
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    expect(client.calls.some((c) => c.method === 'session.setMode')).toBe(false);
    expect(usePrefs.getState().bypassConfirmed).toEqual({});

    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Bypass/ }));
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: DANGER_DIALOGS.bypass.confirm }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'bypass' } });
    expect(usePrefs.getState().bypassConfirmed).toEqual({ p1: true });

    // The host echoes the new mode; the chip turns to danger styling.
    store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, permissionMode: 'bypass' } } }));
    const chip = await screen.findByRole('button', { name: 'Mode: Bypass' });
    expect(chip).toHaveClass('text-error-foreground');
    expect(chip).not.toHaveClass('text-muted-foreground'); // cn() drops the grey: no CSS-order fight
    store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, permissionMode: 'ask' } } }));
    await user.click(await screen.findByRole('button', { name: 'Mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Bypass/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.calls.filter((c) => c.method === 'session.setMode')).toHaveLength(2);
  });
});

describe('per-project mode memory', () => {
  it('opening a project restores its last mode; projects without one use the Settings default', async () => {
    usePrefs.getState().update({ defaultMode: 'plan', modeByProject: { p2: 'dont-ask' } });
    const store = createIdxStore('w1', { draft: { model: null, mode: 'ask', profileId: 'personal' }, boot: { status: 'ready', error: null } });
    const actions = createActions(createFakeHost({ 'project.open': () => makeProject({ id: 'p2' }) }), store);
    await actions.openProject('p2');
    expect(store.getState().draft.mode).toBe('dont-ask');
    await actions.openProject('p3');
    expect(store.getState().draft.mode).toBe('plan');
    await actions.setMode('auto');
    expect(usePrefs.getState().modeByProject).toEqual({ p2: 'dont-ask', p3: 'auto' });
    actions.dispose();
  });

  it('stored prefs from older builds or hand edits are sanitized; old values keep their meaning', () => {
    expect(sanitizePrefs({ defaultMode: 'auto', modeByProject: { a: 'plan', b: 'yolo' }, bypassConfirmed: { a: true, b: 'yes' } }))
      .toMatchObject({ defaultMode: 'auto', modeByProject: { a: 'plan' }, bypassConfirmed: { a: true } });
    expect(sanitizePrefs({ defaultMode: 'bypassPermissions' }).defaultMode).toBe(DEFAULT_PREFS.defaultMode);
    expect(sanitizePrefs('junk')).toEqual(DEFAULT_PREFS);
  });
});

describe('Cursor permission mode picker (IDX-562)', () => {
  const cursorState = () => ({
    ...state(),
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'cur', kind: 'cursor' }) },
    profiles: [makeProfile({ id: 'cur', provider: 'cursor' })],
    agentModes: ['agent', 'plan', 'ask'],
  });
  it('offers Bypass and Accept edits next to Ask and Plan, and shows Auto / Don\'t ask dimmed with the reason', async () => {
    const { user } = renderWithIdx(<ModePicker />, { state: cursorState() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    const items = screen.getAllByRole('menuitemcheckbox');
    const live = items.filter((i) => i.getAttribute('aria-disabled') !== 'true').map((i) => i.textContent ?? '');
    for (const label of ['Ask first', 'Accept edits', 'Plan only', 'Bypass']) expect(live.some((t) => t.startsWith(label))).toBe(true);
    const dimmed = screen.getAllByRole('menuitem').filter((i) => i.getAttribute('aria-disabled') === 'true');
    expect(dimmed.map((i) => i.textContent ?? '').join('|')).toMatch(/Auto.*no classifier mode/);
    expect(dimmed.map((i) => i.textContent ?? '').join('|')).toMatch(/Don't ask.*no deny-unless-allowed/);
  });
});
