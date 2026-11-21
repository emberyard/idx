import { AGY_MODES, AGY_MODE_COPY, AGY_UNAVAILABLE_MODES, CURSOR_CLI, GEMINI_UNAVAILABLE_MODES, GROK_CLI, MODE_JUDGE, MODE_MENU, MODE_RISK, PERMISSION_MODES, TRUST } from '#config';
import { CHAT_SURFACE } from '@idx/protocol/config-chatstd';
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
  it('lists Ask first, Accept edits, Plan only and Run without asking; Auto and Don\'t ask sit under More modes', async () => {
    const { user } = renderWithIdx(<ModePicker />, { state: state() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    const items = screen.getAllByRole('menuitemcheckbox');
    const primary = PERMISSION_MODES.filter((m) => (MODE_MENU.primary as readonly string[]).includes(m.id));
    expect(items.map((i) => within(i).getByText(primary[items.indexOf(i)]!.label).textContent)).toEqual(['Ask first', 'Accept edits', 'Plan only', 'Run without asking']);
    const bypass = items[3]!;
    expect(within(bypass).getByText(/publishing/)).not.toHaveClass('sr-only');
    // IDX-1183 R3-34: the row is one line. Bypass is not a red label; the shield stays.
    expect(bypass).not.toHaveClass('text-danger-text');
    expect(bypass.className).not.toMatch(/warning|attn/);
    expect(bypass.querySelector('svg')).toHaveClass('lucide-shield-alert');
    expect(items.every((i) => i.querySelector('svg'))).toBe(true);
    expect(items[0]).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByRole('menuitem', { name: new RegExp(MODE_JUDGE.label) })).toBeNull();
    expect(screen.queryByText(TRUST.rememberChoice)).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more }));
    const more = screen.getAllByRole('menuitemcheckbox').map((i) => i.textContent ?? '');
    expect(more[0]).toContain('Auto');
    expect(more[0]).toContain(MODE_RISK.cautionTag);
    expect(more[1]).toContain("Don't ask");
    expect(more.some((t) => /⌘|⇧|⌥/.test(t))).toBe(false);
  });

  it('a non-dangerous mode switches the live session at once and is remembered for the project', async () => {
    const { user, client } = renderWithIdx(<ModePicker />, { state: state() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Accept edits/ }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'accept-edits' } });
    expect(usePrefs.getState().modeByProject).toEqual({ p1: 'accept-edits' });
  });

  it('Run without asking confirms once on this install, inside the menu; after that it switches straight away', async () => {
    const { user, client, store } = renderWithIdx(<ModePicker />, { state: state() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Run without asking/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(screen.getByRole('menuitem', { name: CHAT_SURFACE.bypass.confirm })).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: CHAT_SURFACE.bypass.cancel }));
    expect(client.calls.some((c) => c.method === 'session.setMode')).toBe(false);
    expect(usePrefs.getState().runWithoutAskingSeen).toBe(false);
    expect(usePrefs.getState().bypassConfirmed).toEqual({});

    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Run without asking/ }));
    await user.click(screen.getByRole('menuitem', { name: CHAT_SURFACE.bypass.turnOn }));
    expect(client.calls.filter((c) => c.method === 'session.setMode').at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'bypass' } });
    expect(usePrefs.getState().runWithoutAskingSeen).toBe(true);
    expect(usePrefs.getState().bypassConfirmed).toEqual({ p1: true });

    // The host echoes the new mode; the chip stays the same ink as every other mode (the bypass colour rule).
    store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, permissionMode: 'bypass' } } }));
    const chip = await screen.findByRole('button', { name: 'Mode: Run without asking' });
    expect(chip.className).not.toMatch(/danger/);
    expect(chip).not.toHaveClass('bg-danger-surface');
    expect(chip.className).not.toMatch(/warning|attn/);
    expect(chip).not.toHaveClass('text-muted-foreground'); // cn() drops the grey: no CSS-order fight
    store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, permissionMode: 'ask' } } }));
    await user.click(await screen.findByRole('button', { name: 'Mode: Ask first' }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Run without asking/ }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(client.calls.filter((c) => c.method === 'session.setMode')).toHaveLength(2);
  });

  it('arrow keys move the row and Enter picks it; Approve for me is not a mode row', async () => {
    const { user, client, store } = renderWithIdx(<ModePicker />, { state: state() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    await user.keyboard('{ArrowDown}{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'accept-edits' } });
    await user.click(screen.getByRole('button', { name: 'Mode: Accept edits' }));
    expect(screen.queryByRole('menuitem', { name: /Approve for me/ })).toBeNull();
    expect(screen.getAllByRole('menuitem').some((row) => row.textContent?.includes('Approve for me'))).toBe(false);
    expect(store.getState().view).not.toBe('settings');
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
  it('offers Run without asking, Accept edits and Auto (Smart Auto, ticket 711) next to Ask and Plan, and shows Don\'t ask dimmed with the reason', async () => {
    const { user } = renderWithIdx(<ModePicker />, { state: cursorState() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    const items = screen.getAllByRole('menuitemcheckbox');
    const live = items.filter((i) => i.getAttribute('aria-disabled') !== 'true').map((i) => i.textContent ?? '');
    for (const label of ['Ask first', 'Accept edits', 'Plan only', 'Run without asking']) expect(live.some((t) => t.startsWith(label))).toBe(true);
    const dimmed = screen.getAllByRole('menuitem').filter((i) => i.getAttribute('aria-disabled') === 'true');
    expect(dimmed.map((i) => i.textContent ?? '')).toEqual([expect.stringMatching(/^Don't ask.*no deny-unless-allowed/)]);
    await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more }));
    expect(screen.getByRole('menuitemcheckbox', { name: /^Auto/ }).textContent ?? '').toContain(CURSOR_CLI.modeCopy.auto);
  });
});

describe('ticket 711: every agent lists all six modes, a missing one dimmed with its reason', () => {
  const agentState = (kind: 'gemini' | 'grok', agentModes: string[] | null) => ({
    ...state(),
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: kind, kind }) },
    profiles: [makeProfile({ id: kind, provider: kind })],
    agentModes,
  });
  it('Gemini: Auto and Don\'t ask dimmed with Gemini\'s reason; its own four live with its own words', async () => {
    const { user } = renderWithIdx(<ModePicker />, { state: agentState('gemini', ['default', 'autoEdit', 'yolo', 'plan']) });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    const live = screen.getAllByRole('menuitemcheckbox').filter((i) => i.getAttribute('aria-disabled') !== 'true').map((i) => i.textContent ?? '');
    expect(live.map((t) => ['Ask first', 'Accept edits', 'Plan only', 'Run without asking'].find((l) => t.startsWith(l)))).toEqual(['Ask first', 'Accept edits', 'Plan only', 'Run without asking']);
    expect(live[0]).toContain("Gemini's default mode");
    const dimmed = screen.getAllByRole('menuitem').filter((i) => i.getAttribute('aria-disabled') === 'true').map((i) => i.textContent ?? '');
    expect(dimmed).toEqual([`Auto${GEMINI_UNAVAILABLE_MODES.auto}`, `Don't ask${GEMINI_UNAVAILABLE_MODES['dont-ask']}`]);
  });
  it('Grok: Don\'t ask dimmed (terminal only), Auto live with the caution tag', async () => {
    const { user } = renderWithIdx(<ModePicker />, { state: agentState('grok', null) });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    const dimmed = screen.getAllByRole('menuitem').filter((i) => i.getAttribute('aria-disabled') === 'true').map((i) => i.textContent ?? '');
    expect(dimmed).toEqual([`Don't ask${GROK_CLI.unavailableModes['dont-ask']!.replaceAll('`', '')}`]); // the description renders code spans without backticks
    await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more }));
    const auto = screen.getByRole('menuitemcheckbox', { name: /^Auto/ });
    expect(auto).not.toHaveAttribute('aria-disabled');
    expect(auto).toHaveTextContent(MODE_RISK.cautionTag);
  });
});

describe('IDX-734: Antigravity (agy) terminal chats have a Mode menu', () => {
  const agyProfile = makeProfile({ id: 'agy', provider: 'gemini', kind: 'antigravity-default' });
  const agyState = (over: Record<string, unknown> = {}) => ({
    ...state(),
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'agy', kind: 'gemini', providerSessionId: 'agy:x' }) },
    profiles: [agyProfile],
    ...over,
  });
  it('lists Ask first, Accept edits, Auto (Caution, Preview), Plan, Run without asking with agy words; Don\'t ask dimmed with the reason; says a change waits for the next start', async () => {
    const { user } = renderWithIdx(<ModePicker />, { state: agyState() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    const top = screen.getAllByRole('menuitemcheckbox').filter((i) => i.getAttribute('aria-disabled') !== 'true').map((i) => i.textContent ?? '');
    expect(top.map((t) => ['Ask first', 'Accept edits', 'Plan only', 'Run without asking'].find((l) => t.startsWith(l)))).toEqual(['Ask first', 'Accept edits', 'Plan only', 'Run without asking']);
    expect(top[0]).toContain(AGY_MODE_COPY.ask);
    expect(screen.getAllByRole('menuitem').filter((i) => i.getAttribute('aria-disabled') === 'true').map((i) => i.textContent ?? ''))
      .toEqual([`Don't ask${AGY_UNAVAILABLE_MODES['dont-ask']}`]);
    expect(screen.getByText(AGY_MODES.appliesNext)).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more }));
    const auto = screen.getByRole('menuitemcheckbox', { name: /^Auto/ }).textContent ?? '';
    expect(auto).toContain(MODE_RISK.cautionTag);
    expect(auto).toContain(AGY_MODES.autoTag);
    expect(auto).toContain(AGY_MODE_COPY.auto);
  });
  it('a pick on a running chat is saved on the chat (session.setMode) and never becomes Gemini\'s remembered mode; no "remember" row', async () => {
    const { user, client } = renderWithIdx(<ModePicker />, { state: agyState() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    expect(screen.queryByText(TRUST.rememberChoice)).toBeNull();
    await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /^Auto/ }));
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'auto' } });
    expect(usePrefs.getState().modeByProject).toEqual({});
    expect(usePrefs.getState().lastGeminiMode).toBeFalsy();
  });
  it('on the Start card (no chat yet) the pick lands in the draft', async () => {
    const { user, store } = renderWithIdx(<ModePicker />, { state: { ...state(), sessions: {}, activeSessionByProject: {}, profiles: [agyProfile], draft: { model: null, mode: 'ask' as const, profileId: 'agy' } } });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    expect(screen.queryByText(AGY_MODES.appliesNext)).toBeNull(); // nothing is running yet
    await user.click(screen.getByRole('menuitemcheckbox', { name: /^Plan only/ }));
    expect(store.getState().draft.mode).toBe('plan');
  });
});
