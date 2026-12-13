import { CLI_SWITCH, MODELS, type AgentChoice, type PermissionModeId } from '#config';
import { beforeEach, describe, expect, it } from 'vitest';
import { modelForProject, preferredModel, rememberModel } from '../composer/modelPrefs';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { usePrefs, sanitizePrefs } from '../theme/prefs';
import { createActions } from './actions';
import { carryOnSwitch, nearestSaferMode } from './cliSwitch';
import { agentOf, modeForProject, modeKey, rememberMode } from './modes';
import { profileForProject, setProjectStartCli, startCliFor } from './profiles';
import { createIdxStore } from './store';

const CLIS: AgentChoice[] = ['claude', 'gemini', 'antigravity', 'grok', 'cursor'];
const MODES: PermissionModeId[] = ['ask', 'accept-edits', 'auto', 'dont-ask', 'plan', 'bypass'];

beforeEach(() => { localStorage.clear(); usePrefs.setState({ ...sanitizePrefs({}) }); });

describe('IDX-471: carry-over matrix (mode), every CLI to every CLI', () => {
  it('keeps the mode wherever the new CLI offers it, else steps to a mode the CLI offers that is no riskier', () => {
    for (const from of CLIS) for (const to of CLIS) for (const mode of MODES) {
      const r = carryOnSwitch({ from, to, mode, model: null, targetModel: null });
      if (to === 'antigravity' || from === to) { expect(r).toEqual({ mode, model: null, note: null }); continue; }
      const offered = CLI_SWITCH.modes[to];
      expect(offered).toContain(r.mode);
      if (offered.includes(mode)) { expect(r.mode).toBe(mode); expect(r.note).toBeNull(); } else {
        const rank = (m: PermissionModeId) => CLI_SWITCH.modeSafety.indexOf(m);
        expect(rank(r.mode)).toBeLessThanOrEqual(rank(mode));
        expect(r.note).toMatch(/isn't available in .*: using /);
      }
    }
  });
  it('the audit examples: Claude Plan only stays Plan only on Grok; Auto goes to Ask first on Cursor with a note', () => {
    expect(carryOnSwitch({ from: 'claude', to: 'grok', mode: 'plan', model: null, targetModel: null })).toEqual({ mode: 'plan', model: null, note: null });
    expect(carryOnSwitch({ from: 'claude', to: 'cursor', mode: 'auto', model: null, targetModel: null })).toEqual({ mode: 'ask', model: null, note: "Auto isn't available in Cursor: using Ask first." });
    expect(carryOnSwitch({ from: 'grok', to: 'gemini', mode: 'auto', model: null, targetModel: null }).mode).toBe('ask');
    expect(carryOnSwitch({ from: 'claude', to: 'cursor', mode: 'dont-ask', model: null, targetModel: null }).mode).toBe('ask');
  });
  it('Bypass stays on a CLI that has it and is never swapped for something riskier', () => {
    expect(carryOnSwitch({ from: 'claude', to: 'grok', mode: 'bypass', model: null, targetModel: null }).mode).toBe('bypass');
    expect(nearestSaferMode('accept-edits', 'cursor')).toBe('accept-edits');
    expect(nearestSaferMode('dont-ask', 'grok')).toBe('ask');
  });
  it('Antigravity is a pass-through: nothing changes, so the way back finds the draft as it was', () => {
    expect(carryOnSwitch({ from: 'claude', to: 'antigravity', mode: 'plan', model: 'opus', targetModel: null })).toEqual({ mode: 'plan', model: 'opus', note: null });
  });
});

describe('IDX-471: carry-over (model)', () => {
  it('a model id never crosses to another CLI: the new CLI uses its own remembered pick, else its default, and says so', () => {
    expect(carryOnSwitch({ from: 'claude', to: 'grok', mode: 'ask', model: 'opus', targetModel: 'grok-4.7' }).model).toBe('grok-4.7');
    const r = carryOnSwitch({ from: 'claude', to: 'cursor', mode: 'ask', model: 'opus', targetModel: null });
    expect(r.model).toBeNull();
    expect(r.note).toBe("opus isn't available in Cursor: using its default model.");
  });
  it('no note when there was no model to lose, and none for another account of the same CLI', () => {
    expect(carryOnSwitch({ from: 'claude', to: 'grok', mode: 'ask', model: null, targetModel: 'grok-4.7' }).note).toBeNull();
    expect(carryOnSwitch({ from: 'claude', to: 'claude', mode: 'plan', model: 'opus', targetModel: 'sonnet' })).toEqual({ mode: 'plan', model: 'opus', note: null });
  });
  it('Gemini and Antigravity are one provider: the model list is the same', () => {
    expect(carryOnSwitch({ from: 'gemini', to: 'antigravity', mode: 'ask', model: 'g', targetModel: null }).model).toBe('g');
  });
});

describe('IDX-471: one remembered model per CLI', () => {
  it('a Grok pick never becomes the next Claude chat preset or the app-wide last model', () => {
    rememberModel('p1', 'opus', 'claude');
    rememberModel('p1', 'grok-4.7', 'grok');
    expect(preferredModel('p1', 'claude')).toBe('opus');
    expect(preferredModel('p1', 'grok')).toBe('grok-4.7');
    expect(usePrefs.getState().lastModel).toBe('opus');
    expect(modelForProject('p1')).toBe('opus');
  });
  it('Grok pick in a project where Claude never picked: Claude stays on its default', () => {
    rememberModel('p2', 'grok-4.7', 'grok');
    expect(preferredModel('p2', 'claude')).toBeNull();
    expect(usePrefs.getState().lastModel).toBeNull();
  });
  it('Cursor, Gemini and Grok each have their own key', () => {
    rememberModel('p1', 'c', 'cursor'); rememberModel('p1', 'g', 'gemini'); rememberModel('p1', 'k', 'grok');
    expect(JSON.parse(localStorage.getItem(MODELS.prefsStorageKey) ?? '{}')).toMatchObject({ 'p1#cursor': 'c', 'p1#gemini': 'g', 'p1#grok': 'k' });
  });
  it('migration: Claude and Gemini picks stay put; a Grok id an older build put under Claude moves to the Grok key (not deleted)', () => {
    localStorage.setItem(MODELS.prefsStorageKey, JSON.stringify({ p1: 'opus', 'p1#gemini': 'gem', p2: 'grok-4.7', p3: 'grok-build-plan', 'p3#grok': 'grok-4.5', p4: 'sonnet[1m]' }));
    usePrefs.setState({ lastModel: 'grok-4.7' });
    expect(preferredModel('p1', 'claude')).toBe('opus');
    expect(preferredModel('p1', 'gemini')).toBe('gem');
    expect(preferredModel('p4', 'claude')).toBe('sonnet[1m]');
    expect(preferredModel('p2', 'claude')).toBeNull(); // not Claude's, and lastModel from a Grok pick is not offered either
    expect(preferredModel('p2', 'grok')).toBe('grok-4.7');
    expect(preferredModel('p3', 'grok')).toBe('grok-4.5'); // an existing Grok key wins
    rememberModel('p1', 'opus-2', 'claude'); // the next write persists the move and loses nothing
    const stored = JSON.parse(localStorage.getItem(MODELS.prefsStorageKey)!) as Record<string, string>;
    expect(stored).toMatchObject({ p1: 'opus-2', 'p1#gemini': 'gem', 'p2#grok': 'grok-4.7', 'p3#grok': 'grok-4.5', p4: 'sonnet[1m]' });
    expect(stored.p2).toBeUndefined();
  });
});

describe('IDX-471: one remembered mode per CLI', () => {
  it('Cursor does not share Gemini mode memory', () => {
    usePrefs.getState().update({ bypassConfirmed: { p1: true } }); // ticket 1720: Bypass applies only where it was confirmed
    rememberMode('p1', 'plan', 'gemini');
    rememberMode('p1', 'bypass', 'cursor');
    expect(modeForProject('p1', 'gemini')).toBe('plan');
    expect(modeForProject('p1', 'cursor')).toBe('bypass');
    expect(agentOf('cursor')).toBe('cursor');
    expect(usePrefs.getState().modeByProject).toEqual({ [modeKey('p1', 'gemini')]: 'plan', [modeKey('p1', 'cursor')]: 'bypass' });
    expect(usePrefs.getState()).toMatchObject({ lastGeminiMode: 'plan', lastCursorMode: 'bypass' });
  });
  it('existing prefs are kept: Gemini memory stays, Cursor starts at the Settings default (nothing is copied, nothing reset)', () => {
    usePrefs.setState(sanitizePrefs({ modeByProject: { p1: 'accept-edits', 'p1#gemini': 'plan', 'p1#grok': 'ask' }, lastMode: 'auto', lastGeminiMode: 'plan', lastGrokMode: 'ask' }));
    const s = usePrefs.getState();
    expect(s.modeByProject).toEqual({ p1: 'accept-edits', 'p1#gemini': 'plan', 'p1#grok': 'ask' });
    expect(s).toMatchObject({ lastMode: 'auto', lastGeminiMode: 'plan', lastGrokMode: 'ask', lastCursorMode: null, newChatCli: 'last', newChatCliByProject: {} });
    expect(modeForProject('p1', 'gemini')).toBe('plan');
    expect(modeForProject('p1', 'cursor')).toBe(s.defaultMode);
  });
});

describe('IDX-471: which CLI a new chat starts on', () => {
  const claude = makeProfile({ id: 'personal', label: 'Personal' });
  const gem = makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-default' });
  const grok = makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' });
  const cursor = makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' });
  const agy = makeProfile({ id: 'agy', label: 'Agy', provider: 'gemini', kind: 'antigravity-default', env: { IDX_AGY_PERSONAL_CHAT_OFF: '••••' } });
  const all = [claude, gem, agy, grok, cursor];

  it('default is Last used: unchanged behaviour (the last account used wins)', () => {
    usePrefs.setState({ lastProfileId: 'grok', profileByProject: { p1: 'grok' } });
    expect(usePrefs.getState().newChatCli).toBe('last');
    expect(startCliFor('p1')).toBeNull();
    expect(profileForProject(all, 'p1')).toBe('grok');
  });
  it('a CLI in Settings beats the last one used, on the account last used with that CLI', () => {
    usePrefs.setState({ lastProfileId: 'grok', profileByProject: { p1: 'grok' }, newChatCli: 'claude' });
    expect(profileForProject(all, 'p1')).toBe('personal');
    usePrefs.setState({ newChatCli: 'cursor' });
    expect(profileForProject(all, 'p1')).toBe('cur');
    usePrefs.setState({ newChatCli: 'antigravity' });
    expect(profileForProject(all, 'p1')).toBe('agy');
  });
  it('a project pin beats Settings; clearing it follows Settings again; other projects are untouched', () => {
    usePrefs.setState({ newChatCli: 'claude' });
    setProjectStartCli('p1', 'grok');
    expect(profileForProject(all, 'p1')).toBe('grok');
    expect(profileForProject(all, 'p2')).toBe('personal');
    setProjectStartCli('p1', null);
    expect(profileForProject(all, 'p1')).toBe('personal');
  });
  it('a pinned account (ticket 288) still wins; a CLI with no usable account falls through to the old order', () => {
    usePrefs.setState({ newChatCli: 'grok', defaultAccountByProject: { p1: 'gem' } });
    expect(profileForProject(all, 'p1')).toBe('gem');
    expect(profileForProject([claude, gem], 'p2')).toBe('personal');
  });
  it('stored values are checked: a bad CLI name drops back to Last used', () => {
    expect(sanitizePrefs({ newChatCli: 'bogus', newChatCliByProject: { p1: 'grok', p2: 'last', p3: 'nope' } })).toMatchObject({ newChatCli: 'last', newChatCliByProject: { p1: 'grok' } });
  });
});

describe('IDX-471: switching CLI in a blank chat (actions)', () => {
  const claude = makeProfile({ id: 'personal', label: 'Personal' });
  const grok = makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' });
  const cursor = makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' });
  const agy = makeProfile({ id: 'agy', label: 'Agy', provider: 'gemini', kind: 'antigravity-default', env: { IDX_AGY_PERSONAL_CHAT_OFF: '••••' } });
  const setup = (mode: PermissionModeId, model: string | null = null) => {
    const store = createIdxStore('w1', {
      activeProjectId: 'p1', windowProjectIds: ['p1'], profiles: [claude, agy, grok, cursor], boot: { status: 'ready', error: null },
      projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) }, draft: { model, mode, profileId: 'personal' },
    });
    return { store, actions: createActions(createFakeHost({ 'session.create': () => makeSession() }), store) };
  };
  it('ticket 1126: switching CLI loads that CLI\'s remembered mode and model, not the one just left', () => {
    const { store, actions } = setup('plan', 'opus');
    rememberMode('p1', 'auto', 'grok');
    rememberModel('p1', 'grok-4', 'grok');
    actions.setDraftProfile('grok');
    expect(store.getState().draft).toMatchObject({ mode: 'auto', model: 'grok-4', profileId: 'grok' });
    expect(store.getState().draft.switchNote).toContain('From last time');
    rememberMode('p1', 'plan');
    actions.setDraftProfile('personal');
    expect(store.getState().draft.mode).toBe('plan');
  });
  it('a CLI with no memory starts on its own default, and a vanished model falls back quietly', async () => {
    const { store, actions } = setup('auto', 'opus');
    // ticket 1699: the list in the store is judged only for the account it belongs to.
    store.setState({ models: [{ value: 'sonnet', displayName: 'Sonnet' }], modelsAccount: 'cur' });
    rememberModel('p1', 'gone-model', 'cursor');
    actions.setDraftProfile('cur');
    expect(store.getState().draft.model).toBeNull();
    expect(store.getState().draft.switchNote).toContain('gone-model is not offered any more');
    await actions.setMode('plan');
    expect(store.getState().draft.switchNote).toBeUndefined();
  });
  it('through Antigravity and on: Plan and the Claude model are still there when the draft comes back', () => {
    const { store, actions } = setup('plan', 'opus');
    actions.setDraftProfile('agy');
    expect(store.getState().draft).toMatchObject({ mode: 'plan', model: 'opus', profileId: 'agy', modelAgent: 'claude' });
    actions.setDraftProfile('personal');
    expect(store.getState().draft).toMatchObject({ mode: 'plan', model: 'opus' });
    actions.setDraftProfile('agy');
    actions.setDraftProfile('grok'); // Grok loads its own memory (none here), never Claude's plan or model
    expect(store.getState().draft).toMatchObject({ mode: 'accept-edits', model: null, profileId: 'grok' });
  });
  it('a Grok pick does not preselect the Claude model on the way back', async () => {
    const { store, actions } = setup('ask', 'opus');
    await actions.setModel('opus');
    actions.setDraftProfile('grok');
    await actions.setModel('grok-4.7');
    actions.setDraftProfile('personal');
    expect(store.getState().draft.model).toBe('opus');
  });
  it("starting Antigravity leaves Gemini's remembered mode alone", async () => {
    rememberMode('p1', 'plan', 'gemini');
    const { store, actions } = setup('bypass');
    store.setState((st) => ({ draft: { ...st.draft, profileId: 'agy' } }));
    const host = createFakeHost({ 'session.create': () => makeSession({ projectId: 'p1', profileId: 'agy', kind: 'gemini', permissionMode: 'ask' }) });
    await createActions(host, store).startAntigravity();
    expect(actions).toBeDefined();
    expect(modeForProject('p1', 'gemini')).toBe('plan');
  });
});
