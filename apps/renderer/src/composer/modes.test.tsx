import { AGY_MODES, AGY_MODE_COPY, AGY_UNAVAILABLE_MODES, CURSOR_CLI, GEMINI_UNAVAILABLE_MODES, GROK_CLI, MODE_JUDGE, MODE_MENU, MODE_RISK, PERMISSION_MODES, TRUST } from '#config';
import { CHAT_SURFACE } from '@idx/protocol/config-chatstd';
import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  it('ticket 1406, 1953: three modes, one short line each; the rest under More; no "Choose what to hold"', async () => {
    const { user } = renderWithIdx(<ModePicker />, { state: state('bypass') });
    await user.click(screen.getByRole('button', { name: 'Mode: Run without asking' }));
    const items = screen.getAllByRole('menuitemcheckbox');
    expect(items.map((i) => (i.textContent ?? ''))).toEqual(MODE_MENU.primary.map((id) => `${PERMISSION_MODES.find((m) => m.id === id)!.label}${MODE_MENU.lines[id]}`));
    expect(screen.getByRole('menuitem', { name: MODE_MENU.more })).toBeInTheDocument();
    const bypass = items[2]!;
    expect(within(bypass).getByText(MODE_MENU.lines.bypass)).not.toHaveClass('sr-only');
    // ticket 2055: the one red row.
    expect(bypass).toHaveClass('text-danger-text');
    expect(items[0]).not.toHaveClass('text-danger-text');
    expect(bypass.className).not.toMatch(/warning|attn/);
    expect(bypass.querySelector('svg')).toHaveClass('lucide-shield-alert');
    expect(items.every((i) => i.querySelector('svg'))).toBe(true);
    expect(items[2]).toHaveAttribute('aria-checked', 'true');
    expect(screen.queryByTestId('bypass-choose-hold')).toBeNull();
    expect(screen.queryByText(/allow rule/)).toBeNull();
    expect(screen.queryByRole('menuitem', { name: new RegExp(MODE_JUDGE.label) })).toBeNull();
    expect(screen.queryByText(TRUST.rememberChoice)).toBeNull();
    expect(screen.queryByText(/Auto|Don't ask/)).toBeNull();
  });

  it('ticket 1406: with Settings ▸ Advanced on, Auto and Don\'t ask are back under More modes', async () => {
    usePrefs.setState({ moreModesInMenu: true });
    try {
      const { user } = renderWithIdx(<ModePicker />, { state: state() });
      await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
      await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more }));
      const more = screen.getAllByRole('menuitemcheckbox').map((i) => i.textContent ?? '');
      expect(more.find((t) => t.startsWith('Auto'))).toContain(MODE_RISK.cautionTag);
      expect(more.some((t) => t.startsWith("Don't ask"))).toBe(true);
      expect(more.some((t) => /⌘|⇧|⌥/.test(t))).toBe(false);
    } finally { usePrefs.setState({ moreModesInMenu: false }); }
  });

  it('ticket 1406: a chat already on Auto keeps it; the menu shows that row checked with where it is set, and nothing is written', async () => {
    const st = { ...state(), sessions: { s1: makeSession({ id: 's1', projectId: 'p1', permissionMode: 'auto' }) } };
    const { user, client } = renderWithIdx(<ModePicker />, { state: st });
    await user.click(screen.getByRole('button', { name: 'Mode: Auto' }));
    const auto = screen.getByRole('menuitemcheckbox', { name: /Auto/ });
    expect(auto).toHaveAttribute('aria-checked', 'true');
    expect(within(auto).getByText(MODE_MENU.advancedNote)).toBeInTheDocument();
    expect(screen.queryByRole('menuitemcheckbox', { name: /Don't ask/ })).toBeNull();
    expect(client.calls.some((c) => c.method === 'session.setMode')).toBe(false);
  });

  it('ticket 1406: a chat on Don\'t ask keeps it, says what it does, and its link opens the Advanced switch', async () => {
    const st = { ...state(), sessions: { s1: makeSession({ id: 's1', projectId: 'p1', permissionMode: 'dont-ask' }) } };
    const { user, client, store } = renderWithIdx(<ModePicker />, { state: st });
    await user.click(screen.getByRole('button', { name: "Mode: Don't ask" }));
    const row = screen.getByRole('menuitemcheckbox', { name: /Don't ask/ });
    expect(row).toHaveAttribute('aria-checked', 'true');
    expect(row).toHaveTextContent(MODE_MENU.lines['dont-ask']);
    expect(screen.queryByRole('menuitemcheckbox', { name: /^Auto/ })).toBeNull();
    await user.click(screen.getByTestId('mode-advanced-link'));
    expect(store.getState().view).toBe('settings');
    expect(client.calls.some((c) => c.method === 'session.setMode')).toBe(false);
  });

  it('ticket 1406: the Advanced switch is off unless stored true (sanitize)', () => {
    expect(sanitizePrefs({}).moreModesInMenu).toBe(false);
    expect(sanitizePrefs({ moreModesInMenu: 'yes' }).moreModesInMenu).toBe(false);
    expect(sanitizePrefs({ moreModesInMenu: true }).moreModesInMenu).toBe(true);
    expect(DEFAULT_PREFS.moreModesInMenu).toBe(false);
  });

  it('a non-dangerous mode switches the live session at once and is remembered for the project', async () => {
    const { user, client } = renderWithIdx(<ModePicker />, { state: state() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more }));
    await user.click(screen.getByRole('menuitemcheckbox', { name: /Edits only|Allow edits/ }));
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

    // The host echoes the new mode; the chip carries the mark styles.css paints red (ticket 2055).
    store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, permissionMode: 'bypass' } } }));
    const chip = await screen.findByRole('button', { name: 'Mode: Run without asking' });
    expect(chip).toHaveAttribute('data-mode-caution');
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
    await user.keyboard('{ArrowDown}{Enter}'); // ticket 1953: Ask first, Plan only, Run without asking; the rest under More
    expect(client.calls.at(-1)).toEqual({ method: 'session.setMode', params: { sessionId: 's1', mode: 'plan' } });
    await user.click(screen.getByRole('button', { name: 'Mode: Plan only' }));
    expect(screen.queryByRole('menuitem', { name: /Approve for me/ })).toBeNull();
    expect(screen.queryAllByRole('menuitem').some((row) => row.textContent?.includes('Approve for me'))).toBe(false);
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
  // ticket 1406: the six-mode view is Settings ▸ Data and privacy ▸ Advanced ▸ Auto and Don't ask in the mode menu.
  beforeEach(() => usePrefs.setState({ moreModesInMenu: true }));
  afterEach(() => usePrefs.setState({ moreModesInMenu: false }));
  const cursorState = () => ({
    ...state(),
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'cur', kind: 'cursor' }) },
    profiles: [makeProfile({ id: 'cur', provider: 'cursor' })],
    agentModes: ['agent', 'plan', 'ask'],
  });
  it('ticket 1953: a Cursor chat lists three modes, the rest under More, and no Auto or Don\'t ask by default', async () => {
    usePrefs.setState({ moreModesInMenu: false });
    const { user } = renderWithIdx(<ModePicker />, { state: cursorState() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    const texts = screen.getAllByRole('menuitemcheckbox').map((i) => i.textContent ?? '');
    expect(texts.some((t) => /^Auto|^Don't ask/.test(t))).toBe(false);
    expect(screen.getByRole('menuitem', { name: MODE_MENU.more })).toBeInTheDocument();
  });
  it('offers Run without asking, Edits only and Auto (Smart Auto, ticket 711) next to Ask and Plan, and shows Don\'t ask dimmed with the reason', async () => {
    const { user } = renderWithIdx(<ModePicker />, { state: cursorState() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    const main = screen.getAllByRole('menuitemcheckbox').map((i) => i.textContent ?? '');
    for (const label of ['Ask first', 'Plan only', 'Run without asking']) expect(main.some((t) => t.startsWith(label))).toBe(true);
    const dimmed = screen.getAllByRole('menuitem').filter((i) => i.getAttribute('aria-disabled') === 'true');
    expect(dimmed.map((i) => i.textContent ?? '')).toEqual([expect.stringMatching(/^Don't ask.*no deny-unless-allowed/)]);
    await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more }));
    expect(screen.getByRole('menuitemcheckbox', { name: /^Allow edits/ })).toBeInTheDocument();
    expect(screen.getByRole('menuitemcheckbox', { name: /^Auto/ }).textContent ?? '').toContain(CURSOR_CLI.modeCopy.auto);
  });
});

describe('ticket 711: every agent lists all six modes, a missing one dimmed with its reason', () => {
  // ticket 1406: the six-mode view is Settings ▸ Data and privacy ▸ Advanced ▸ Auto and Don't ask in the mode menu.
  beforeEach(() => usePrefs.setState({ moreModesInMenu: true }));
  afterEach(() => usePrefs.setState({ moreModesInMenu: false }));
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
    expect(live.map((t) => ['Ask first', 'Plan only', 'Run without asking'].find((l) => t.startsWith(l)))).toEqual(['Ask first', 'Plan only', 'Run without asking']);
    expect(live[0]).toContain("Gemini's default mode");
    const dimmed = screen.getAllByRole('menuitem').filter((i) => i.getAttribute('aria-disabled') === 'true').map((i) => i.textContent ?? '');
    expect(dimmed).toEqual([`Auto${GEMINI_UNAVAILABLE_MODES.auto}`, `Don't ask${GEMINI_UNAVAILABLE_MODES['dont-ask']}`]);
    await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more })); // ticket 1953: the fourth is under More
    expect(screen.getByRole('menuitemcheckbox', { name: /^Allow edits/ })).not.toHaveAttribute('aria-disabled');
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
  // ticket 1406: the six-mode view is Settings ▸ Data and privacy ▸ Advanced ▸ Auto and Don't ask in the mode menu.
  beforeEach(() => usePrefs.setState({ moreModesInMenu: true }));
  afterEach(() => usePrefs.setState({ moreModesInMenu: false }));
  const agyProfile = makeProfile({ id: 'agy', provider: 'gemini', kind: 'antigravity-default' });
  const agyState = (over: Record<string, unknown> = {}) => ({
    ...state(),
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'agy', kind: 'gemini', providerSessionId: 'agy:x' }) },
    profiles: [agyProfile],
    ...over,
  });
  it('lists Ask first, Edits only, Auto (Caution, Preview), Plan, Run without asking with agy words; Don\'t ask dimmed with the reason; says a change waits for the next start', async () => {
    const { user } = renderWithIdx(<ModePicker />, { state: agyState() });
    await user.click(screen.getByRole('button', { name: 'Mode: Ask first' }));
    const top = screen.getAllByRole('menuitemcheckbox').filter((i) => i.getAttribute('aria-disabled') !== 'true').map((i) => i.textContent ?? '');
    expect(top.map((t) => ['Ask first', 'Plan only', 'Run without asking'].find((l) => t.startsWith(l)))).toEqual(['Ask first', 'Plan only', 'Run without asking']);
    expect(top[0]).toContain(AGY_MODE_COPY.ask);
    expect(screen.getAllByRole('menuitem').filter((i) => i.getAttribute('aria-disabled') === 'true').map((i) => i.textContent ?? ''))
      .toEqual([`Don't ask${AGY_UNAVAILABLE_MODES['dont-ask']}`]);
    expect(screen.getByText(AGY_MODES.appliesNext)).toBeInTheDocument();
    await user.click(screen.getByRole('menuitem', { name: MODE_MENU.more }));
    expect(screen.getByRole('menuitemcheckbox', { name: /^Allow edits/ })).toBeInTheDocument();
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
