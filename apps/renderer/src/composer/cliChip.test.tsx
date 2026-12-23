import { GEMINI_TERMINAL_START, ACCOUNT_CAPABILITIES, AGENT_CHOICE_LABEL, BILLED_MODEL_CONFIRM, CLI_CHIP, CURSOR_CLI, MODELS, TERMINAL_START_CLIS } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { AntigravityStart } from '../antigravity/AntigravityChat';
import { TerminalDraftStart } from '../app/TerminalDraftStart';
import type { ModelInfo } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { openModelTray, pickAgent, trayRow } from '../test/modelTray';
import { renderWithIdx } from '../test/render';
import { isMetered } from '../store/profiles';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { billedModelConfirmed, isBilledModel } from './billedModel';
import { Composer } from './Composer';
import { CliPicker } from './Pickers';
import { buildModelMenu, cursorAutoTarget } from './models';
import { tipOf } from '../test/tooltip';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';

/** ticket 472: the CLI chip comes first (CLI, Model, Effort, Mode) on every surface, is fixed once a chat starts, and a billed Cursor model asks once per project. */
const inc = (v: string) => ({ value: v, displayName: v, description: CURSOR_CLI.copy.includedBadge });
const bill = (v: string) => ({ value: v, displayName: v, description: CURSOR_CLI.copy.meteredBadge });
const CURSOR: ModelInfo[] = [bill('gpt-5.3-codex-high'), inc('composer-2.5'), bill('claude-opus-5-thinking-high'), inc('cursor-grok-4.6-high')];
const CLAUDE: ModelInfo[] = [{ value: 'default', displayName: 'Default (recommended)', isDefault: true, supportsEffort: true, effortLevels: ['low', 'high'] } as ModelInfo];

const personal = makeProfile({ id: 'personal', label: 'Personal' });
const work = makeProfile({ id: 'work', label: 'Work', kind: 'claude-subscription' });
const gem = makeProfile({ id: 'gem', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
const grok = makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' });
const cur = makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' });
const agy = makeProfile({ id: 'agy', label: 'Antigravity', provider: 'gemini', kind: 'antigravity-default' });
const ALL = [personal, gem, agy, grok, cur];

const host = (list: ModelInfo[]) => createFakeHost({ 'account.models': () => ({ models: list, source: 'cli' }), 'session.models': () => list });
const project = (id: string) => makeProject({ id, path: `/work/${id}` });
const draftState = (profileId: string, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  activeProjectId: 'p1', projects: { p1: project('p1'), p2: project('p2') }, profiles: ALL, activeSessionByProject: { p1: null },
  draft: { model: null, mode: 'ask', profileId, ...extra },
});
const order = () => Array.from(document.querySelectorAll<HTMLElement>('[data-picker]')).map((e) => e.dataset.picker);

// ticket 710: the flat model list (Latest models first: Off); the split is latestModels.test.tsx.
beforeEach(() => usePrefs.setState(sanitizePrefs({ latestModelsFirst: false })));

describe('ticket 472: agent chip first, named by the agent', () => {
  it('ticket 1707: the message box row is the mode at the left and the four picker words (harness, account, model, effort) at the right; no sliders chip', async () => {
    renderWithIdx(<Composer />, { client: host(CLAUDE), state: draftState('personal') as never });
    await waitFor(() => expect(document.querySelector('[data-picker=mode]')).not.toBeNull());
    const shown = Array.from(document.querySelectorAll<HTMLElement>('[data-picker]')).filter((e) => !e.closest('[data-composer-palette]')).map((e) => e.dataset.picker);
    expect(shown).toEqual(['mode', 'harness', 'account', 'model', 'effort']);
    expect(document.querySelector('[data-composer-palette] [data-picker=profile]')).toBeNull();
    expect(document.querySelector('[data-composer-palette] [data-picker=effort]')).toBeNull();
  });
  it('ticket 1707: the terminal Start card has the same row as the message box', async () => {
    renderWithIdx(<TerminalDraftStart />, { client: host(CLAUDE), state: draftState('personal', { surface: 'terminal' }) as never });
    await waitFor(() => expect(document.querySelector('[data-picker=effort]')).not.toBeNull());
    expect(order()).toEqual(['mode', 'harness', 'account', 'model', 'effort']);
  });
  it('ticket 1707: the Antigravity card has the same row (IDX-734: its Mode menu included)', async () => {
    renderWithIdx(<AntigravityStart />, { client: host(CLAUDE), state: draftState('agy') as never });
    // ticket 1824: a sole account named like its harness leaves the account word out.
    await waitFor(() => expect(order()).toEqual(['mode', 'harness', 'model', 'effort']));
    expect(screen.getByRole('button', { name: 'Agent: Antigravity' })).toBeInTheDocument();
  });
  for (const [id, cli] of [['personal', 'claude'], ['gem', 'gemini'], ['agy', 'antigravity'], ['grok', 'grok'], ['cur', 'cursor']] as const) {
    it(`the chip reads "${AGENT_CHOICE_LABEL[cli]}" for ${cli}`, () => {
      renderWithIdx(<CliPicker />, { client: host([]), state: draftState(id) as never });
      const chip = screen.getByRole('button', { name: `${CLI_CHIP.ariaPrefix}: ${AGENT_CHOICE_LABEL[cli]}` });
      expect(chip.querySelector('[data-picker-label]')).toHaveTextContent(new RegExp(`^${AGENT_CHOICE_LABEL[cli]}$`));
    });
  }
  it('the account name follows the agent name only when that agent has two accounts', () => {
    renderWithIdx(<CliPicker />, { client: host([]), state: { ...draftState('work'), profiles: [personal, work, gem] } as never });
    expect(screen.getByRole('button', { name: 'Agent: Claude · Work' })).toBeInTheDocument();
  });
  it('the menu lists each agent with its accounts; one account = the agent row, several = a heading and one row per account', async () => {
    const { user } = renderWithIdx(<CliPicker />, { client: host([]), state: { ...draftState('personal'), profiles: [personal, work, gem, cur] } as never });
    await user.click(screen.getByRole('button', { name: /^Agent: / }));
    const menu = screen.getByRole('menu', { name: CLI_CHIP.menuLabel });
    expect(within(menu).getByText('Claude')).toBeInTheDocument(); // heading
    expect(within(menu).getByRole('menuitemcheckbox', { name: /^Personal/ })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemcheckbox', { name: /^Work/ })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemcheckbox', { name: /^Gemini/ })).toBeInTheDocument();
    expect(within(menu).getByRole('menuitemcheckbox', { name: /^Cursor/ })).toBeInTheDocument();
  });
  it('IDX-1117: switching the agent in a draft keeps the typed text and attachments stay on the draft', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(CLAUDE), state: draftState('personal') as never });
    const box = await screen.findByRole('textbox', { name: 'Message' });
    await user.type(box, 'keep this');
    await pickAgent(user, /^Grok/);
    expect(store.getState().draft.profileId).toBe('grok');
    expect(box).toHaveValue('keep this');
  });
  it('picking an agent before the first send goes through the existing switch (setDraftProfile)', async () => {
    const { user, store } = renderWithIdx(<CliPicker />, { client: host([]), state: draftState('personal') as never });
    await user.click(screen.getByRole('button', { name: /^Agent: / }));
    await user.click(await screen.findByRole('menuitemcheckbox', { name: /^Grok/ }));
    expect(store.getState().draft.profileId).toBe('grok');
  });
});

describe('ticket 472: the agent is fixed once the chat has started', () => {
  const started = (profileId: string, kind: 'claude' | 'cursor', profiles = ALL) => renderWithIdx(<CliPicker />, { client: host([]), state: {
    activeProjectId: 'p1', projects: { p1: project('p1') }, profiles, activeSessionByProject: { p1: 's1' },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind, profileId }) }, draft: { model: null, mode: 'ask', profileId },
  } as never });
  it('read-only with the reason on hover when there is no other account of that agent', () => {
    started('cur', 'cursor');
    const chip = screen.getByRole('button', { name: 'Agent: Cursor' });
    expect(chip).toBeDisabled();
    expect(chip).toHaveAttribute('data-locked', 'true');
    expect(chip.getAttribute('aria-description')).toContain(CLI_CHIP.fixed('Cursor'));
    expect(chip).not.toHaveAttribute('title');
    // IDX-793: a started chat still shows the CLI name. A compact slab is what drops it.
    expect(chip.querySelector('[data-picker-label]')).toHaveTextContent('Cursor');
  });
  it('with a second account of the same agent the chip opens a menu of only that agent, after the warning', async () => {
    const { user } = started('personal', 'claude', [personal, work, gem]);
    const chip = screen.getByRole('button', { name: 'Agent: Claude · Personal' });
    expect(chip).toBeEnabled();
    expect(chip.getAttribute('aria-description')).toContain(CLI_CHIP.fixed('Claude'));
    await user.click(chip);
    const menu = screen.getByRole('menu', { name: CLI_CHIP.menuLabel });
    expect(within(menu).getByRole('menuitem', { name: /^Work/ })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /^Gemini/ })).toBeNull();
  });
});

describe('IDX-1408: a chip hover never doubles a full stop', () => {
  for (const [profileId, kind, agent] of [['agy', 'gemini', 'antigravity'], ['personal', 'claude', 'claude'], ['cur', 'cursor', 'cursor']] as const) {
    it(`a started ${agent} chat: the agent chip's hover reads one sentence after another`, () => {
      renderWithIdx(<CliPicker />, { client: host([]), state: {
        activeProjectId: 'p1', projects: { p1: project('p1') }, profiles: ALL, activeSessionByProject: { p1: 's1' },
        sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind, profileId }) }, draft: { model: null, mode: 'ask', profileId },
      } as never });
      const chip = document.querySelector('[data-picker="profile"]')!;
      const tip = chip.getAttribute('aria-description') ?? '';
      expect(tip).toContain(CLI_CHIP.fixed(AGENT_CHOICE_LABEL[agent]));
      expect(tip).not.toMatch(/\.\s*\./);
    });
  }
});

describe('ticket 472 / ticket 476: the Start card only offers agents that can start a terminal chat', () => {
  it('Claude, Antigravity, Grok and Cursor are pickable; Gemini says why it is chat view only and cannot be picked', async () => {
    const { user, store } = renderWithIdx(<TerminalDraftStart />, { client: host(CLAUDE), state: draftState('personal', { surface: 'terminal' }) as never });
    expect(TERMINAL_START_CLIS).toEqual({ claude: true, codex: false, antigravity: true, gemini: false, grok: true, cursor: true, kimi: false, opencode: false, dsh: false, acp: false });
    // ticket 1707: the Harness picker; on a terminal draft a harness that cannot start there is dimmed with the reason.
    await user.click(screen.getByRole('button', { name: /^Agent: / }));
    const menu = await screen.findByRole('dialog', { name: 'Agent' });
    const row = menu.querySelector<HTMLElement>('[data-harness-row="gemini"]')!;
    expect(row).toBeDisabled();
    expect(menu).toHaveTextContent(COMPOSER_PICKERS.copy.noTerminal('Gemini'));
    for (const id of ['antigravity', 'grok', 'cursor']) expect(menu.querySelector(`[data-harness-row="${id}"]`)).not.toBeDisabled();
    await user.click(menu.querySelector<HTMLElement>('[data-harness-row="grok"]')!);
    expect(store.getState().draft.profileId).toBe('grok');
    expect(store.getState().draft.surface).toBe('terminal'); // still the terminal Start card
    expect(screen.getByTestId('terminal-draft')).toHaveTextContent('Opens Grok in a real terminal');
  });
  it('ticket 1893: the card says one line, and nothing about agents that are not chosen', () => {
    renderWithIdx(<TerminalDraftStart />, { client: host(CLAUDE), state: draftState('personal', { surface: 'terminal' }) as never });
    expect(screen.getByTestId('terminal-draft')).toHaveTextContent('Opens Claude in a real terminal. You type your message there.');
    expect(screen.getByTestId('terminal-draft')).not.toHaveTextContent(/Gemini|trust/);
    expect(screen.getByRole('radio', { name: 'Terminal' })).toHaveAttribute('aria-checked', 'true');
  });
});

describe('ticket 472: a Cursor model that bills per token asks once per project', () => {
  const pickBilled = async (user: ReturnType<typeof renderWithIdx>['user'], name = 'gpt-5.3-codex-high') => {
    const tray = await openModelTray(user);
    // ticket 1573: every agent is a group of the one list (this fake answers every account with the same list): the Cursor groups are picked from.
    const rows = within(tray).getAllByRole('option').filter((o) => /^Cursor/.test(o.closest('[role=group]')?.getAttribute('aria-label') ?? '') && (o.textContent ?? '').startsWith(name));
    await user.click(rows[0]!);
  };
  it('first time asks (what it costs per token class; included stays free), Cancel changes nothing, yes applies and is remembered for the project', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(CURSOR), state: draftState('cur') as never });
    await pickBilled(user);
    const dialog = await screen.findByRole('dialog');
    expect(dialog).toHaveTextContent(BILLED_MODEL_CONFIRM.title('gpt-5.3-codex-high'));
    expect(dialog).toHaveTextContent(/input, output and cached tokens/);
    expect(dialog).toHaveTextContent(/Included in your plan/);
    await user.click(within(dialog).getByRole('button', { name: BILLED_MODEL_CONFIRM.cancel }));
    expect(store.getState().draft.model).toBeNull();
    await pickBilled(user);
    await user.click(within(await screen.findByRole('dialog')).getByRole('button', { name: BILLED_MODEL_CONFIRM.confirm }));
    await waitFor(() => expect(store.getState().draft.model).toBe('gpt-5.3-codex-high'));
    expect(billedModelConfirmed('p1', 'gpt-5.3-codex-high')).toBe(true);
    // Another billed model in the same project: no second question.
    await pickBilled(user, 'claude-opus-5-thinking-high');
    expect(screen.queryByRole('button', { name: BILLED_MODEL_CONFIRM.confirm })).toBeNull(); // ticket 1388: the picker stays open after a pick, so only the question is checked
    await waitFor(() => expect(store.getState().draft.model).toBe('claude-opus-5-thinking-high'));
  });
  it('another project asks again', async () => {
    usePrefs.getState().update({ billedModelsConfirmed: { p1: true } });
    const { user } = renderWithIdx(<Composer />, { client: host(CURSOR), state: { ...draftState('cur'), activeProjectId: 'p2', activeSessionByProject: { p2: null } } as never });
    await pickBilled(user);
    expect(await screen.findByRole('dialog')).toHaveTextContent(BILLED_MODEL_CONFIRM.title('gpt-5.3-codex-high'));
  });
  it('included models and Auto never ask', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(CURSOR), state: draftState('cur') as never });
    await pickBilled(user, 'composer-2.5');
    expect(screen.queryByRole('button', { name: BILLED_MODEL_CONFIRM.confirm })).toBeNull(); // ticket 1388: the picker stays open after a pick, so only the question is checked
    await waitFor(() => expect(store.getState().draft.model).toBe('composer-2.5'));
    const cursorAuto = within(await openModelTray(user)).getAllByRole('option', { name: new RegExp(`^${MODELS.autoLabel}`) }).filter((o) => /^Cursor/.test(o.closest('[role=group]')?.getAttribute('aria-label') ?? ''));
    await user.click(cursorAuto[0]!);
    expect(screen.queryByRole('button', { name: BILLED_MODEL_CONFIRM.confirm })).toBeNull(); // ticket 1388: the picker stays open after a pick, so only the question is checked
  });
  it('a billed model that comes back from memory in a project that never said yes is not used silently: back to Auto', async () => {
    const { store } = renderWithIdx(<Composer />, { client: host(CURSOR), state: draftState('cur', { model: 'gpt-5.3-codex-high' }) as never });
    await waitFor(() => expect(store.getState().draft.model).toBeNull());
  });
  it('Auto never resolves to a billed model', () => {
    const menu = buildModelMenu(CURSOR, 'cursor');
    expect(isBilledModel(menu, menu.auto.value)).toBe(false);
    expect(menu.autoTarget).toBeDefined();
    expect(isBilledModel(menu, menu.autoTarget!)).toBe(false);
    const billedOnly = buildModelMenu([bill('gpt-5.3-codex-high'), bill('claude-opus-5-thinking-high')], 'cursor');
    expect(cursorAutoTarget([bill('gpt-5.3-codex-high')])).toBeUndefined();
    expect(billedOnly.autoTarget).toBeUndefined(); // nothing included to resolve to: plain Auto, no billed target
    expect(isBilledModel(billedOnly, 'gpt-5.3-codex-high')).toBe(true);
    expect(isBilledModel(billedOnly, 'an-id-the-list-does-not-know')).toBe(true); // never presented as free
  });
  it('only Cursor asks: other agents never do', () => {
    expect(isBilledModel(buildModelMenu(CLAUDE, 'claude'), 'default')).toBe(false);
  });
});

describe('ticket 472: the Cursor account is not "flat"', () => {
  it('billing varies (the plan pool is included, the rest bills per token); the account itself is not metered, so the per-model confirm is what guards the billed ones', () => {
    expect(ACCOUNT_CAPABILITIES['cursor-default'].billing).toBe('varies');
    expect(isMetered(cur)).toBe(false);
  });
});

describe('IDX-1183 UX-03: agents the host cannot find are not choices', () => {
  it('on a project page, opening the agent menu groups a missing agent under "Not installed"; picking it opens setup and never changes the agent', async () => {
    const { CLI_READINESS } = await import('#config');
    const client = createFakeHost({
      'account.models': () => ({ models: CLAUDE, source: 'cli' }), 'session.models': () => CLAUDE,
      'gemini.check': () => ({ found: false, auth: 'none', agyFound: false, tried: [] }) as never,
      'grok.check': () => ({ found: true, auth: 'ok', tried: [] }) as never,
      'cursor.check': () => ({ found: true, tried: [] }) as never,
    });
    const { user, store } = renderWithIdx(<CliPicker />, { client, state: draftState('personal') });
    await user.click(screen.getByRole('button', { name: /^Agent: / }));
    expect(await screen.findByText(CLI_READINESS.notInstalledGroup)).toBeInTheDocument();
    const row = screen.getByRole('menuitem', { name: new RegExp(`^${AGENT_CHOICE_LABEL.gemini}`) });
    expect(row).not.toHaveAttribute('title');
    expect(tipOf(row)).toBe(CLI_READINESS.notInstalledRowHint(AGENT_CHOICE_LABEL.gemini));
    expect(screen.getByRole('menuitemcheckbox', { name: new RegExp(`^${AGENT_CHOICE_LABEL.grok}`) })).toBeInTheDocument(); // an installed one stays a choice
    await user.click(row);
    expect(store.getState().draft.profileId).toBe('personal');
    expect(store.getState().settingsSection).toBe('profiles');
  });
});
