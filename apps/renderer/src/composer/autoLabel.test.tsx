import { CURSOR_CLI, GEMINI_MODE_COPY, GROK_CLI, MODE_MENU, MODELS, permissionModeDescription, PERMISSION_MODES } from '#config';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { openModelTray, trayRows, findModelWord } from '../test/modelTray';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { Composer } from './Composer';
import { buildModelMenu, cursorAutoTarget } from './models';

// ticket 710: these cases check the flat list (Settings > Latest models first: Off); the Latest / More split is latestModels.test.tsx.
beforeEach(() => usePrefs.getState().update({ latestModelsFirst: false }));

/** IDX-470: one name, "Auto", for "the agent picks the model", on every CLI, draft and started; Cursor's menu in two groups. */
const B = MODELS.gemini.brands[0]![0];
const CLAUDE = [{ value: 'default', displayName: 'Default (recommended)', resolvedModel: 'fam-a-5-5', isDefault: true }, { value: 'fam-a', displayName: 'Fam A 5.5', resolvedModel: 'fam-a-5-5' }];
const GEMINI = [{ value: MODELS.autoAlias, displayName: 'Auto' }, { value: `${B}-3.8-flash`, displayName: `${B}-3.8-flash` }];
const GROK = [{ value: 'grok-4.7', displayName: 'Grok 4.7' }];
// Real ids from packages/adapter-cursor/src/fixtures (cursor-agent 2026.01.23); the adapter tags each description with its badge.
const inc = (v: string) => ({ value: v, displayName: v, description: CURSOR_CLI.copy.includedBadge });
const bill = (v: string) => ({ value: v, displayName: v, description: CURSOR_CLI.copy.meteredBadge });
const CURSOR = [bill('gpt-5.3-codex-high'), inc('composer-2.5-fast'), inc('composer-2.5'), bill('claude-opus-5-thinking-high'), inc('cursor-grok-4.6-high'), bill('gemini-3.7-flash-high')];

const profiles = [
  makeProfile({ id: 'personal', label: 'Personal' }), makeProfile({ id: 'gem', label: 'Gem', provider: 'gemini', kind: 'gemini-default' }),
  makeProfile({ id: 'grok', label: 'Grok', provider: 'grok', kind: 'grok-default' }), makeProfile({ id: 'cur', label: 'Cursor', provider: 'cursor', kind: 'cursor-default' }),
];
const LISTS: Record<string, ModelInfo[]> = { personal: CLAUDE, gem: GEMINI, grok: GROK, cur: CURSOR };

function render(agent: 'claude' | 'gemini' | 'grok' | 'cursor', phase: 'draft' | 'started', opts: { list?: boolean; model?: string } = {}) {
  const profileId = { claude: 'personal', gemini: 'gem', grok: 'grok', cursor: 'cur' }[agent];
  const list = opts.list === false ? [] : LISTS[profileId]!;
  const client = createFakeHost({ 'account.models': () => ({ models: list, source: 'cli' }), 'session.models': () => list });
  return renderWithIdx(<Composer />, { client, state: {
    activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, profiles,
    activeSessionByProject: { p1: phase === 'started' ? 's1' : null },
    sessions: phase === 'started' ? { s1: makeSession({ id: 's1', projectId: 'p1', kind: agent, profileId, ...(opts.model ? { model: opts.model } : {}) }) } : {},
    draft: { model: null, mode: 'ask', profileId },
  } });
}

describe('IDX-789: the model chip does not say Auto (that word is the permission mode)', () => {
  // A started chat never says "Default model": it names the model, or the agent when its default is not reported yet (IDX-1259). A draft keeps the plain words.
  const chipName = { claude: 'Model: Fam A 5.5', gemini: 'Model: model list not read yet', grok: 'Model: model list not read yet', cursor: 'Model: composer-2.5' } as const;
  const startedName = { ...chipName, gemini: 'Model: model list not read yet', grok: 'Model: model list not read yet' } as const;
  for (const agent of ['claude', 'gemini', 'grok', 'cursor'] as const) {
    for (const phase of ['draft', 'started'] as const) {
      it(`${phase} ${agent}`, async () => {
        render(agent, phase);
        expect(await findModelWord((phase === 'started' ? startedName : chipName)[agent].slice('Model: '.length))).toBeInTheDocument();
      });
    }
  }
  it('Grok: the draft chip (no list yet) and the started chip say the agent, never "Default model"', async () => {
    const { unmount } = render('grok', 'draft', { list: false });
    expect(await findModelWord('model list not read yet')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Model: default' })).toBeNull();
    unmount();
    render('grok', 'started');
    expect(await findModelWord('model list not read yet')).toBeInTheDocument();
  });
  it('Cursor: a started chat on the model the default resolved to names that model; a real pick shows its name', async () => {
    const { unmount } = render('cursor', 'started', { model: 'composer-2.5' });
    expect(await findModelWord('composer-2.5')).toBeInTheDocument();
    unmount();
    render('cursor', 'started', { model: 'gpt-5.3-codex-high' });
    expect(await findModelWord('gpt-5.3-codex-high')).toBeInTheDocument();
  });
  it('Cursor with no included model listed reads plain "Auto" (never claims included)', async () => {
    const menu = buildModelMenu([bill('gpt-5.3-codex-high')], 'cursor');
    expect(menu.auto.label).toBe(MODELS.autoLabel);
    expect(menu.auto.description).toBe(MODELS.cursorNoIncludedHint);
    expect(cursorAutoTarget([{ value: 'gpt-5.3-codex-high', displayName: 'x', description: CURSOR_CLI.copy.meteredBadge }])).toBeUndefined();
  });
});

describe('IDX-470: Cursor model menu, two groups', () => {
  it('Included in your plan, then Billed per token with a tag; Auto resolves to the plain included model', async () => {
    const { user } = render('cursor', 'draft');
    const menu = await openModelTray(user, 'Model: composer-2.5');
    const content = menu.textContent ?? '';
    expect(content.indexOf(MODELS.cursorGroups.included)).toBeGreaterThan(-1);
    expect(content.indexOf(MODELS.cursorGroups.billed)).toBeGreaterThan(content.indexOf(MODELS.cursorGroups.included));
    // ticket 1573: every agent is a group of the one list; the price groups are the Cursor ones.
    const items = Array.from(menu.querySelectorAll('[role=group][aria-label^="Cursor"] [role=option]')).map((e) => e.textContent ?? '');
    const at = (id: string) => items.findIndex((t) => t.startsWith(id));
    // included rows (plan) come before every billed row
    for (const i of ['composer-2.5', 'composer-2.5-fast', 'cursor-grok-4.6-high']) for (const b of ['gpt-5.3-codex-high', 'claude-opus-5-thinking-high', 'gemini-3.7-flash-high']) expect(at(i)).toBeLessThan(at(b));
    // billed rows carry the tag, included rows do not
    expect(items[at('claude-opus-5-thinking-high')]).toContain(MODELS.cursorGroups.billedTag);
    expect(items[at('composer-2.5')]).not.toContain(MODELS.cursorGroups.billedTag);
    // the badge is said once, by the group, not again in each row
    expect(items.filter((t) => t.includes(CURSOR_CLI.copy.meteredBadge))).toHaveLength(0);
    expect(buildModelMenu(CURSOR as never, 'cursor').autoTarget).toBe('composer-2.5');
  });
  it('a model the agent gives a name for keeps that name; its id stays in the second line', () => {
    const menu = buildModelMenu([{ value: 'composer-2.5', displayName: 'Composer 2.5', description: CURSOR_CLI.copy.includedBadge }], 'cursor');
    expect(menu.rows[0]).toMatchObject({ label: 'Composer 2.5', billing: 'included', description: `\`composer-2.5\` · ${MODELS.noCliDescription(MODELS.providerLabel.cursor)}`, unsourced: true });
  });
  it('a row without the adapter badge is never presented as included', () => {
    expect(buildModelMenu([{ value: 'x-1', displayName: 'X', description: '' }], 'cursor').rows[0]!.billing).toBe('billed');
  });
});

describe('IDX-470: mode copy per agent', () => {
  const claudeAuto = PERMISSION_MODES.find((m) => m.id === 'auto')!.description;
  it("Claude's classifier line stays on Claude and is not on Grok or Cursor", () => {
    expect(permissionModeDescription('auto', 'claude')).toBe(claudeAuto);
    for (const id of GROK_CLI.modes) expect(permissionModeDescription(id, 'grok')).not.toMatch(/classifier/i);
    expect(permissionModeDescription('auto', 'grok')).toBe(GROK_CLI.modeCopy.auto);
    for (const id of ['ask', 'accept-edits', 'plan', 'bypass'] as const) expect(permissionModeDescription(id, 'cursor')).toBe(CURSOR_CLI.modeCopy[id]);
  });
  it('Cursor Edits only and Run without asking, and Grok Edits only, say the product does it', () => {
    expect(permissionModeDescription('accept-edits', 'cursor')).toMatch(/^Done by /);
    expect(permissionModeDescription('bypass', 'cursor')).toMatch(/^This chat runs every command without asking first/);
    expect(permissionModeDescription('accept-edits', 'grok')).toMatch(/^Done by /);
    expect(permissionModeDescription('bypass', 'grok')).toMatch(/^This chat runs every command without asking first/);
  });
  it('ticket 711: Gemini says what each of its own modes does', () => {
    for (const id of ['ask', 'accept-edits', 'plan', 'bypass'] as const) expect(permissionModeDescription(id, 'gemini')).toBe(GEMINI_MODE_COPY[id]);
    expect(permissionModeDescription('bypass', 'gemini')).toMatch(/^This chat runs every command without asking first/);
  });
  it('the Grok mode menu shows Grok\'s Auto line', async () => {
    usePrefs.setState({ moreModesInMenu: true }); // ticket 1406: Auto is listed only with Settings ▸ Trust ▸ Advanced on
    const { user } = render('grok', 'draft');
    await user.click(await screen.findByRole('button', { name: /Mode: Ask first/ }));
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    usePrefs.setState({ moreModesInMenu: false });
    const auto = screen.getByRole('menuitemcheckbox', { name: /^Auto/ });
    expect(auto).toHaveTextContent(GROK_CLI.modeCopy.auto!);
    expect(auto).not.toHaveTextContent(/classifier/i);
  });
  it('the Cursor mode menu says IDX handles Edits only and Run without asking', async () => {
    const { user } = render('cursor', 'draft');
    await user.click(await screen.findByRole('button', { name: /Mode: Ask first/ }));
    // ticket 1406: Run without asking reads the one short line for every CLI.
    expect(screen.getByRole('menuitemcheckbox', { name: /^Run without asking/ })).toHaveTextContent(MODE_MENU.lines.bypass);
    await user.click(screen.getByRole('menuitem', { name: 'More' })); // ticket 1953: Allow edits is under More
    expect(await screen.findByRole('menuitemcheckbox', { name: /^Allow edits/ })).toHaveTextContent(CURSOR_CLI.modeCopy['accept-edits']!);
  });
});
