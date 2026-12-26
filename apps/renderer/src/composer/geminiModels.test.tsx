import { MODELS, MODEL_SWITCHER, geminiPermissionModes, permissionModeInfo } from '#config';
import { act, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Profile } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { openModelTray, pickAgent, trayRow, trayRows, MODEL_WORD } from '../test/modelTray';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { Composer } from './Composer';
import { customModelNote, nextCustomList } from './CustomModelDialog';
import { savedCustomModels } from './models';

// ticket 710: these cases check the flat list (Settings > Latest models first: Off); the Latest / More split is latestModels.test.tsx.
beforeEach(() => usePrefs.getState().update({ latestModelsFirst: false }));

/** The brand word from config: names come from the id's shape (IDX-92), never a list in IDX. */
const B = MODELS.gemini.brands[0]![0];
const GEM_LIST = [
  { value: MODELS.autoAlias, displayName: 'Auto', description: 'Let the agent decide' },
  ...[`${B}-3.1-pro-preview`, `${B}-3-flash-preview`, `${B}-2.5-pro`, `${B}-3.8-flash`, `${B}-3.5-flash-lite`].map((v) => ({ value: v, displayName: v })),
];

function setup(account: Profile) {
  let profile = account;
  const client = createFakeHost({
    'account.models': () => ({ models: GEM_LIST, source: 'acp' }),
    'session.models': () => GEM_LIST,
    'account.update': (p: { id: string; config?: Record<string, string | null> }) => {
      const models = p.config?.models;
      profile = { ...profile, config: { ...profile.config, ...(models ? { models } : {}) } };
      if (models === null) { const { models: _m, ...rest } = profile.config ?? {}; profile = { ...profile, config: rest }; }
      return profile;
    },
  });
  const state = {
    activeProjectId: 'p1',
    projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
    activeSessionByProject: { p1: 's1' },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: account.id, model: MODELS.autoAlias }) },
    profiles: [makeProfile({ id: 'personal', label: 'Personal' }), account],
    draft: { model: null, mode: 'ask' as const, profileId: account.id },
  };
  return { ...renderWithIdx(<Composer />, { client, state }), client };
}

const keyAccount = makeProfile({ id: 'gk', label: 'AI Studio key', provider: 'gemini', kind: 'gemini-api-key', metered: true });

describe('Gemini model menu (IDX-92 names, IDX-97 custom ids)', () => {
  it('lists friendly names in tier order with the raw id in the row tooltip', async () => {
    const { user } = setup(keyAccount);
    const rows = trayRows(await openModelTray(user, 'Model: model list not read yet')).map((e) => e.textContent ?? '');
    expect(rows.slice(1)).toEqual([
      'Gemini 3.1 Pro · Preview', 'Gemini 2.5 Pro', 'Gemini 3.8 Flash', 'Gemini 3 Flash · Preview', 'Gemini 3.5 Flash-Lite',
      ...MODELS.early.gemini.map((e) => e.name), // IDX-153: built-in early models follow the CLI's list
    ].map((n) => expect.stringContaining(n) as unknown as string));
    const none = MODELS.noCliDescription(MODELS.providerLabel.gemini);
    expect(screen.getByRole('option', { name: /Gemini 3\.1 Pro · Preview/ })).not.toHaveTextContent(none);
    expect(screen.getByRole('option', { name: /Gemini 3\.1 Pro · Preview/ })).not.toHaveTextContent(MODELS.gemini.topHint);
    // Ticket 1379: rows are one line; the raw id is in the tooltip.
    const pro = screen.getByRole('option', { name: /Gemini 2\.5 Pro/ });
    expect(pro).not.toHaveTextContent(`${B}-2.5-pro`);
    await user.hover(pro.querySelector('[data-option-title]')!);
    expect(await screen.findByRole('tooltip')).toHaveTextContent(`${B}-2.5-pro`);
  });

  it('a typed id is checked, saved on the account and picked exactly like a listed model', async () => {
    const { user, client, store } = setup(keyAccount);
    await openModelTray(user, 'Model: model list not read yet');
    await user.click(screen.getByRole('button', { name: MODELS.custom.menuItem }));
    const dialog = await screen.findByRole('dialog', { name: MODELS.custom.dialogTitle });
    expect(within(dialog).getByTestId('custom-model-note')).toHaveTextContent(MODELS.custom.note.apiKey);
    const input = within(dialog).getByTestId('custom-model-input');
    await user.type(input, 'my new model');
    await user.click(within(dialog).getByTestId('custom-model-save'));
    expect(within(dialog).getByRole('alert')).toHaveTextContent(MODELS.custom.errors.spaces);
    expect(client.calls.some((c) => c.method === 'account.update')).toBe(false);
    await user.clear(input);
    await user.type(input, '  my-new-model-x  ');
    await user.click(within(dialog).getByTestId('custom-model-save'));
    expect(client.calls).toContainEqual({ method: 'account.update', params: { id: 'gk', config: { models: 'my-new-model-x' } } });
    expect(client.calls.filter((c) => c.method === 'session.setModel').at(-1)).toEqual({ method: 'session.setModel', params: { sessionId: 's1', model: 'my-new-model-x' } });
    expect(savedCustomModels(store.getState().profiles.find((p) => p.id === 'gk'))).toEqual(['my-new-model-x']);
    // It stays in the menu, under Custom, for this account.
    expect(trayRow(await openModelTray(user), /my-new-model-x/)).toBeInTheDocument();
  });

  it('a host that rejects the save leaves the dialog open and says why', async () => {
    const client = createFakeHost({
      'account.models': () => ({ models: GEM_LIST, source: 'acp' }),
      'session.models': () => GEM_LIST,
      'account.update': () => { throw new Error('disk full'); },
    });
    const { user } = renderWithIdx(<Composer />, { client, state: {
      activeProjectId: 'p1',
      projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
      activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: keyAccount.id, model: MODELS.autoAlias }) },
      profiles: [makeProfile({ id: 'personal', label: 'Personal' }), keyAccount],
      draft: { model: null, mode: 'ask' as const, profileId: keyAccount.id },
    } });
    // The compact model tray: open it from the chip, then "Custom model id…" is a button in it.
    await openModelTray(user);
    await user.click(screen.getByRole('button', { name: MODELS.custom.menuItem }));
    const dialog = await screen.findByRole('dialog', { name: MODELS.custom.dialogTitle });
    await user.type(within(dialog).getByTestId('custom-model-input'), 'my-new-model-x');
    await user.click(within(dialog).getByTestId('custom-model-save'));
    expect(await screen.findByRole('alert')).toHaveTextContent(/disk full|wasn't saved|wasn’t saved/);
    expect(screen.getByRole('dialog', { name: MODELS.custom.dialogTitle })).toBeInTheDocument();
    expect(within(dialog).getByTestId('custom-model-input')).toHaveValue('my-new-model-x');
  });

  it('IDX-153: the built-in early model carries the Early tag and is picked like a listed one', async () => {
    const { user, client } = setup(keyAccount);
    const tray = await openModelTray(user, 'Model: model list not read yet');
    const early = MODELS.early.gemini[0]!;
    const row = trayRow(tray, new RegExp(early.name));
    expect(row).toHaveTextContent(MODELS.early.tag);
    expect(trayRow(tray, /Gemini 2\.5 Pro/)).not.toHaveTextContent(MODELS.early.tag);
    await user.click(row);
    expect(client.calls.at(-1)).toEqual({ method: 'session.setModel', params: { sessionId: 's1', model: early.id } });
  });

  it('IDX-153: a custom entry has a remove (x) in the menu; it is saved off the account and gone', async () => {
    const withCustom = { ...keyAccount, config: { models: 'my-new-model-x, other-y' } };
    const { user, client } = setup(withCustom);
    const tray = await openModelTray(user, 'Model: model list not read yet');
    expect(trayRow(tray, /other-y/)).toBeInTheDocument();
    // ticket 1266: the highlighted custom row offers Remove beside its options.
    await user.hover(trayRow(tray, /my-new-model-x/));
    await user.click(screen.getByRole('button', { name: `${MODELS.custom.remove} my-new-model-x` }));
    expect(client.calls).toContainEqual({ method: 'account.update', params: { id: 'gk', config: { models: 'other-y' } } });
    expect(client.calls.some((c) => c.method === 'session.setModel')).toBe(false); // removing never picks the row
    // The menu stays open and the row is gone.
    expect(await screen.findByRole('dialog', { name: MODEL_SWITCHER.copy.label })).toBeInTheDocument();
    await vi.waitFor(() => expect(screen.queryByRole('option', { name: /my-new-model-x/ })).toBeNull());
    expect(screen.getByRole('option', { name: /other-y/ })).toBeInTheDocument();
  });

  it('IDX-94: a started Gemini quick chat has no fixed agent chip', async () => {
    const gem = makeProfile({ id: 'gemini', label: 'Gemini (your setup)', provider: 'gemini', kind: 'gemini-default' });
    const client = createFakeHost({ 'account.models': () => ({ models: GEM_LIST, source: 'acp' }) });
    renderWithIdx(<Composer />, { client, state: {
      activeProjectId: 'q1', projects: { q1: makeProject({ id: 'q1', kind: 'sandbox', name: 'Quick chat' }) }, activeSessionByProject: { q1: 's9' },
      sessions: { s9: makeSession({ id: 's9', projectId: 'q1', kind: 'gemini', profileId: 'gemini' }) },
      profiles: [makeProfile({ id: 'personal', label: 'Personal' }), gem],
      draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
    } });
    // v5: one chip holds the agent's mark and the model's name; in a started chat it is marked fixed (another agent continues the chat from the panel).
    expect(await screen.findByRole('button', { name: MODEL_WORD })).toHaveAttribute('data-locked', 'true');
  });

  it('Claude chats get no custom id item', async () => {
    const client = createFakeHost({ 'session.models': () => [{ value: 'default', displayName: 'Default', isDefault: true }] });
    const { user } = renderWithIdx(<Composer />, { client, state: {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, profiles: [makeProfile({ id: 'personal', label: 'Personal' })],
      draft: { model: null, mode: 'ask' as const, profileId: 'personal' },
    } });
    await openModelTray(user);
    expect(screen.queryByRole('button', { name: MODELS.custom.menuItem })).toBeNull();
  });

  it('helpers: billing note by account type; list edits keep order and drop duplicates', () => {
    expect(customModelNote({ provider: 'gemini', kind: 'gemini-api-key' })).toBe(MODELS.custom.note.apiKey);
    expect(customModelNote({ provider: 'gemini', kind: 'gemini-vertex' })).toBe(MODELS.custom.note.cloud);
    expect(customModelNote({ provider: 'gemini', kind: 'gemini-google' })).toBe(MODELS.custom.note.other);
    expect(nextCustomList(['a', 'b'], { add: 'a' })).toEqual(['a', 'b']);
    expect(nextCustomList(['a', 'b'], { add: 'c' })).toEqual(['a', 'b', 'c']);
    expect(nextCustomList(['a', 'b'], { remove: 'a' })).toEqual(['b']);
    expect(savedCustomModels({ provider: 'gemini', config: { models: 'x, y,x' } })).toEqual(['x', 'y']);
    expect(savedCustomModels({ provider: 'claude', config: { models: 'x' } })).toEqual([]);
  });
});

describe('ticket 98: a new chat shows the chosen agent’s real models and modes before any message', () => {
  const claudeList = [
    { value: 'default', displayName: 'Default (recommended)', resolvedModel: 'fam-a-5-5', isDefault: true },
    { value: 'fam-a', displayName: 'Fam A 5.5', resolvedModel: 'fam-a-5-5' },
    { value: 'fam-b', displayName: 'Fam B 4.6' },
  ];
  const gem = makeProfile({ id: 'gemini', label: 'Gemini', provider: 'gemini', kind: 'gemini-default' });
  const draftState = (profileId: string, model: string | null = null, mode: 'ask' | 'auto' = 'ask') => ({
    activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: null }, sessions: {},
    profiles: [makeProfile({ id: 'personal', label: 'Personal' }), gem],
    draft: { model, mode, profileId },
  });
  type Catalog = { models: typeof GEM_LIST; source: 'acp'; modes: string[] };
  const host = (gemini: () => Catalog | Promise<Catalog> = () => ({ models: GEM_LIST, source: 'acp', modes: ['default', 'autoEdit', 'yolo', 'plan'] })) => createFakeHost({
    'account.models': async (p: { id: string }) => (p.id === 'gemini' ? gemini() : { models: claudeList, source: 'cli' as const }),
    'session.models': () => [],
  });
  const modeLabels = () => screen.getAllByRole('menuitemcheckbox').map((e) => e.querySelector('.truncate')?.textContent);

  it('Gemini picked on a blank composer: its models and only its modes; switching to Claude swaps both at once', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(), state: draftState('personal', 'fam-b', 'auto') });
    expect(trayRow(await openModelTray(user, 'Model: Fam B 4.6'), /^Fam A 5\.5/)).toBeInTheDocument();
    await user.keyboard('{Escape}');
    // Pick Gemini in the picker's agent rail.
    await pickAgent(user, /^Gemini/);
    await user.keyboard('{Escape}');
    // The Claude pick is not a Gemini model: back to Auto; Claude's "auto" mode has no Gemini twin: the draft takes the mode a Gemini chat starts in (nothing remembered: the Settings default).
    await vi.waitFor(() => expect(store.getState().draft).toMatchObject({ mode: 'accept-edits', profileId: 'gemini' }));
    expect([null, 'auto']).toContain(store.getState().draft.model); // ticket 1707: the Harness picker does not load the list first, so Default may read null // A new Gemini chat uses the remembered mode, or the Settings default when nothing is remembered.
    const gtray = await openModelTray(user);
    expect(trayRow(gtray, /Gemini 3\.1 Pro · Preview/)).toBeInTheDocument();
    // ticket 1573: a new chat lists every agent, each under its own heading; Gemini's heading holds no Claude model.
    expect(within(within(gtray).getByRole('group', { name: 'Gemini' })).queryByRole('option', { name: /Fam A/ })).toBeNull();
    expect(document.body.textContent).not.toMatch(/after start|once a chat starts/i);
    await user.keyboard('{Escape}');
    act(() => usePrefs.getState().update({ defaultMode: 'ask' })); // ticket 1877: the mode chip shows when the mode is not the usual one
    await user.click(screen.getByRole('button', { name: /^Mode:/ }));
    expect(modeLabels().sort()).toEqual([...geminiPermissionModes(['default', 'autoEdit', 'yolo', 'plan']).map((id) => permissionModeInfo(id).label)].sort());
    expect(modeLabels()).not.toContain(permissionModeInfo('auto').label);
    await user.keyboard('{Escape}');
    // And back to Claude: Claude's list and every mode.
    await pickAgent(user, /^Claude/);
    const ctray = await openModelTray(user);
    expect(await within(ctray).findByRole('option', { name: /^Fam A 5\.5/ })).toBeInTheDocument();
    expect(within(within(ctray).getByRole('group', { name: 'Claude' })).queryByRole('option', { name: /Gemini 3\.1/ })).toBeNull();
    await user.keyboard('{Escape}');
    act(() => usePrefs.getState().update({ defaultMode: 'bypass' }));
    await user.click(screen.getByRole('button', { name: /^Mode:/ }));
    expect(modeLabels()).toEqual(['Ask first', 'Plan only', 'Run without asking']); // ticket 1953: Allow edits is under More
    expect(screen.queryByRole('menuitem', { name: 'More modes' })).toBeNull(); // ticket 1406: no More modes by default
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    expect(modeLabels()).toEqual(['Ask first', 'Plan only', 'Run without asking', 'Allow edits']); // ticket 2044: More opens beside the menu; four modes in all: Auto and Don't ask are not listed
  });

  it('plan is offered only when the agent reports it', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(() => ({ models: GEM_LIST, source: 'acp' as const, modes: ['default', 'autoEdit', 'yolo'] })), state: draftState('gemini') });
    await screen.findByRole('button', { name: MODEL_WORD });
    await vi.waitFor(() => expect(screen.getByRole('button', { name: /^Mode:/ })).toBeInTheDocument());
    await user.click(screen.getByRole('button', { name: /^Mode:/ }));
    await vi.waitFor(() => expect(modeLabels()).not.toContain(permissionModeInfo('plan').label));
  });

  it('with nothing known yet the menu shows a short loading row (the probe is still running)', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(() => new Promise<Catalog>(() => undefined)), state: draftState('gemini') });
    const tray = await openModelTray(user);
    const row = within(tray).getByRole('status');
    expect(row).toHaveTextContent(MODELS.loadingLabel);
    expect(row.querySelector('[data-busy]')).not.toBeNull();
  });
});
