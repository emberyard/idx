import { MODELS } from '#config';
import { describe, expect, it } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { nextCustomList } from './CustomModelDialog';
import { buildModelMenu, geminiModelName, isAutoChoice, modelLabel, parseModelId, modelInUseSwap, tierHint, turnModelText } from './models';

/** The brand word from config (IDX-92 names come from the id's shape, never a list). */
const B = MODELS.gemini.brands[0]![0];

// Synthetic ids only: real model names never appear in IDX source or tests.
const m = (value: string, displayName: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName, ...extra });
const DEF = m(MODELS.defaultAlias, 'Default (recommended)', { description: 'Fam A 5.5', resolvedModel: 'fam-a-5-5', isDefault: true });
const LIST: ModelInfo[] = [
  DEF,
  m('fam-b-4-6', 'Fam B 4.6'),
  m('fam-a', 'Fam A 5.5', { resolvedModel: 'fam-a-5-5', description: 'Biggest' }),
  m('fam-a-5-1', 'Fam A 5.1'),
  m('fam-b-5-1', 'Fam B 5.1'),
  m('fam-c-4-6', 'Fam C 4.6'),
  m('fam-a-4-6-20250101', 'Fam A 4.6'),
  m('mystery', 'Mystery'),
];

describe('parseModelId', () => {
  it('splits family from trailing version numbers, ignoring date stamps and tags', () => {
    expect(parseModelId('fam-a-5-5')).toEqual({ family: 'fam-a', version: [5, 5] });
    expect(parseModelId('fam-a-4-6-20250101')).toEqual({ family: 'fam-a', version: [4, 6] });
    expect(parseModelId('fam-a-5-1[1m]')).toEqual({ family: 'fam-a', version: [5, 1] });
    expect(parseModelId('mystery')).toEqual({ family: 'mystery', version: null });
    expect(parseModelId('g-2.5-flash-lite')).toEqual({ family: 'g-flash-lite', version: [2, 5] });
  });
});

describe('buildModelMenu', () => {
  it('is flat: Auto first (explained, naming the resolved model), then every model, families newest first in CLI order', () => {
    const menu = buildModelMenu(LIST, 'claude');
    expect(menu.providerLabel).toBe(MODELS.providerLabel.claude);
    expect(MODELS.autoHint.claude('Claude Opus')).toBe('Claude Code chooses (now Claude Opus)');
    expect(MODELS.autoHint.claude(null)).toBe('Claude Code chooses the model');
    expect(menu.auto).toEqual({ value: MODELS.defaultAlias, label: MODELS.autoLabel, description: MODELS.autoHint.claude('Fam A 5.5') });
    expect(menu.rows.map((r) => r.value)).toEqual(['fam-b-5-1', 'fam-b-4-6', 'fam-a', 'fam-a-5-1', 'fam-a-4-6-20250101', 'fam-c-4-6', 'mystery']);
    expect(menu.rows.find((r) => r.value === 'fam-a')?.description).toBe('Biggest');
  });
  it('compares versions numerically (5-10 beats 5-9)', () => {
    expect(buildModelMenu([m('x-5-9', 'X 5.9'), m('x-5-10', 'X 5.10')], 'claude').rows.map((x) => x.value)).toEqual(['x-5-10', 'x-5-9']);
  });
  it('without a list there is still an Auto row on the default alias', () => {
    const menu = buildModelMenu([], 'claude');
    expect(menu.auto.value).toBe(MODELS.defaultAlias);
    expect(menu.auto.description).toBe(MODELS.autoHint.claude(null));
    expect(menu.rows).toEqual([]);
  });
  it('Gemini: the auto alias row becomes Auto, no "Other" group; ids of an unknown shape keep the CLI order and raw name', () => {
    // Shapes from the Gemini CLI ACP fixture, with synthetic ids.
    const list = [
      m(MODELS.autoAlias, 'Auto', { description: 'Let the CLI decide the best model for the task: g-2.5-pro, g-3.8-flash' }),
      m('g-2.5-pro', 'g-2.5-pro'), m('g-3.8-flash', 'g-3.8-flash'),
    ];
    const menu = buildModelMenu(list, 'gemini', [], []);
    expect(menu.providerLabel).toBe(MODELS.providerLabel.gemini);
    expect(menu.auto).toEqual({ value: MODELS.autoAlias, label: MODELS.autoLabel, description: MODELS.autoHint.gemini() });
    const none = { description: MODELS.noCliDescription(MODELS.providerLabel.gemini), unsourced: true };
    expect(menu.rows).toEqual([{ value: 'g-2.5-pro', label: 'g-2.5-pro', ...none }, { value: 'g-3.8-flash', label: 'g-3.8-flash', ...none }]);
    expect(isAutoChoice(MODELS.autoAlias, menu)).toBe(true);
    expect(isAutoChoice(MODELS.defaultAlias, menu)).toBe(true);
    expect(isAutoChoice('g-2.5-pro', menu)).toBe(false);
    // The chip names the auto row plainly, never its long CLI description.
    expect(modelLabel(MODELS.defaultAlias, list)).toBe('Auto');
    expect(modelLabel(MODELS.autoAlias, list)).toBe('Auto');
  });
  it('IDX-92: Gemini rows get friendly names, tier order (Pro, Flash, Flash-Lite), newest first; no invented tier line', () => {
    // Rahul's v0.1.12 list, in the order the CLI reported it (raw names, no descriptions).
    const list = [
      m(MODELS.autoAlias, 'Auto', { description: 'Let the CLI decide' }),
      ...[`${B}-3.1-pro-preview`, `${B}-3-flash-preview`, `${B}-2.5-pro`, `${B}-3.8-flash`, `${B}-3.5-flash-lite`].map((id) => m(id, id)),
    ];
    const menu = buildModelMenu(list, 'gemini', [], []);
    expect(menu.rows.map((r) => r.label)).toEqual([
      'Gemini 3.1 Pro · Preview', 'Gemini 2.5 Pro', 'Gemini 3.8 Flash', 'Gemini 3 Flash · Preview', 'Gemini 3.5 Flash-Lite',
    ]);
    const none = MODELS.noCliDescription(MODELS.providerLabel.gemini);
    expect(menu.rows.map((r) => r.description)).toEqual([
      `${B}-3.1-pro-preview`, `${B}-2.5-pro`, `${B}-3.8-flash`, `${B}-3-flash-preview`, `${B}-3.5-flash-lite`,
    ].map((id) => `\`${id}\` · ${none}`));
    expect(menu.rows.every((r) => r.unsourced === true)).toBe(true);
    // The chip shows the friendly name too.
    expect(modelLabel(`${B}-2.5-pro`, list)).toBe('Gemini 2.5 Pro');
  });
  it('IDX-92: with only an older Pro listed, that one is the top Pro; a CLI description wins over the hint', () => {
    const menu = buildModelMenu([m(`${B}-2.5-pro`, `${B}-2.5-pro`), m(`${B}-3.8-flash`, 'Nice name', { description: 'From the CLI' })], 'gemini', [], []);
    expect(menu.rows).toEqual([
      { value: `${B}-2.5-pro`, label: 'Gemini 2.5 Pro', description: `\`${B}-2.5-pro\` · ${MODELS.noCliDescription(MODELS.providerLabel.gemini)}`, unsourced: true },
      { value: `${B}-3.8-flash`, label: 'Nice name', description: `From the CLI · \`${B}-3.8-flash\`` },
    ]);
  });
  it('IDX-92: a release sorts before its preview; versions compare numerically; unknown shapes follow in CLI order', () => {
    const ids = ['other-model', `${B}-9-argon`, `${B}-3-pro-preview`, `${B}-10-flash`, `${B}-3-pro`, `${B}-9.10-flash`, `${B}-9.9-flash`];
    const menu = buildModelMenu(ids.map((id) => m(id, id)), 'gemini', [], []);
    expect(menu.rows.map((r) => r.value)).toEqual([`${B}-3-pro`, `${B}-3-pro-preview`, `${B}-10-flash`, `${B}-9.10-flash`, `${B}-9.9-flash`, `${B}-9-argon`, 'other-model']);
    expect(menu.rows.at(-1)).toEqual({ value: 'other-model', label: 'other-model', description: MODELS.noCliDescription(MODELS.providerLabel.gemini), unsourced: true });
  });
  it('truncates a long CLI description', () => {
    const long = 'word '.repeat(MODELS.descriptionMaxChars);
    const d = buildModelMenu([m('x-1', 'X 1', { description: long })], 'claude').rows[0]?.description ?? '';
    expect(d.length).toBeLessThanOrEqual(MODELS.descriptionMaxChars);
    expect(d.endsWith('…')).toBe(true);
  });
  it('tierHint reads whole words only', () => {
    expect(tierHint('x-prolific-2')).toBeNull();
    expect(tierHint('x-2-lite-preview')).toBe('Fastest, lightest · Preview');
  });
});

describe('modelLabel', () => {
  it('names the default by the row it resolves to', () => {
    expect(modelLabel(undefined, LIST)).toBe('Fam A 5.5');
    expect(modelLabel(MODELS.defaultAlias, LIST)).toBe('Fam A 5.5');
  });
  it('falls back to the default row description, then to the unknown label', () => {
    expect(modelLabel(undefined, [m(MODELS.defaultAlias, 'Default', { description: 'Fam Z 9' })])).toBe('Fam Z 9');
    expect(modelLabel(undefined, [])).toBe(MODELS.unknownLabel);
  });
  it('shows the display name of an explicit choice, by alias or resolved id', () => {
    expect(modelLabel('fam-b-5-1', LIST)).toBe('Fam B 5.1');
    expect(modelLabel('fam-a-5-5', LIST)).toBe('Fam A 5.5');
    expect(modelLabel('not-in-list', LIST)).toBe('not-in-list');
    expect(modelLabel('claude-opus-4-5', [])).toBe('Claude Opus 4.5');
  });
});

describe('custom ids in the Gemini menu (IDX-97)', () => {
  it('saved ids the CLI does not list come after the list, friendly-named, marked custom; listed ones are not repeated', () => {
    const menu = buildModelMenu([m(MODELS.autoAlias, 'Auto'), m(`${B}-2.5-pro`, `${B}-2.5-pro`)], 'gemini', [`${B}-4-argon`, `${B}-2.5-pro`, 'odd.id:v1'], []);
    expect(menu.rows.map((r) => [r.label, r.custom === true])).toEqual([['Gemini 2.5 Pro', false], ['Gemini 4 Argon', true], ['odd.id:v1', true]]);
    expect(menu.rows[1]?.description).toBe(`${MODELS.custom.rowHint} · \`${B}-4-argon\``);
    expect(modelLabel(`${B}-4-argon`, [])).toBe('Gemini 4 Argon');
  });
});

describe('geminiModelName (IDX-92)', () => {
  it('names <brand>-<version>-<tier>[-<suffix>] ids and rejects every other shape', () => {
    expect(geminiModelName(`${B}-3.1-pro-preview`)).toEqual({ label: 'Gemini 3.1 Pro · Preview', tier: 'pro', version: [3, 1], preview: true });
    expect(geminiModelName(`${B}-3.5-flash-lite`)).toEqual({ label: 'Gemini 3.5 Flash-Lite', tier: 'flash-lite', version: [3, 5], preview: false });
    expect(geminiModelName(`${B}-3-flash-preview`)?.label).toBe('Gemini 3 Flash · Preview');
    expect(geminiModelName(`${B}-3.1-pro-preview-customtools`)?.label).toBe('Gemini 3.1 Pro · Preview · Custom tools');
    expect(geminiModelName(`${B}-2.5-flash-lite-preview-06-17`)?.label).toBe('Gemini 2.5 Flash-Lite · Preview 06-17');
    expect(geminiModelName(`${B}-4-pro-thinking`)?.label).toBe('Gemini 4 Pro · Thinking');
    // A word that is not a known tier still names the model (a new family before the CLI lists it).
    expect(geminiModelName(`${B}-4-argon`)).toEqual({ label: 'Gemini 4 Argon', tier: '', version: [4], preview: false });
    expect(geminiModelName(`${B}-4-argon-preview`)?.label).toBe('Gemini 4 Argon · Preview');
    for (const id of ['auto', 'gemma-4-31b-it', `${B}-pro`, `${B}-embedding-001`, `${B}-3-pro_x`, `${B}-3-4x`, 'g-2.5-pro', '']) expect(geminiModelName(id)).toBeNull();
  });
});

describe('early models and dedupe (IDX-153)', () => {
  const E = [{ id: `${B}-9-zeta`, name: 'Gemini 9 Zeta', note: 'Test model' }];
  const CLI = [m(MODELS.autoAlias, 'Auto'), m(`${B}-2.5-pro`, `${B}-2.5-pro`)];
  const view = (menu: ReturnType<typeof buildModelMenu>) => menu.rows.map((r) => [r.value, r.early === true, r.custom === true]);
  it('adds early models after the CLI rows, tagged, named by the curated list', () => {
    const menu = buildModelMenu(CLI, 'gemini', [], E);
    expect(view(menu)).toEqual([[`${B}-2.5-pro`, false, false], [`${B}-9-zeta`, true, false]]);
    expect(menu.rows[1]?.label).toBe('Gemini 9 Zeta');
    expect(menu.rows[1]?.description).toBe(`Test model · \`${B}-9-zeta\``);
  });
  it('early vs CLI: once the CLI lists the id, the Early copy is dropped', () => {
    const menu = buildModelMenu([...CLI, m(`${B}-9-zeta`, 'From the CLI')], 'gemini', [], E);
    expect(view(menu)).toEqual([[`${B}-2.5-pro`, false, false], [`${B}-9-zeta`, false, false]]);
    expect(menu.rows[1]?.label).toBe('From the CLI');
  });
  it('custom vs CLI: a saved id the CLI lists is not repeated', () => {
    expect(view(buildModelMenu(CLI, 'gemini', [`${B}-2.5-pro`, 'mine-1'], []))).toEqual([[`${B}-2.5-pro`, false, false], ['mine-1', false, true]]);
  });
  it('early vs custom: a saved id that is also an early model shows once, as Early', () => {
    expect(view(buildModelMenu(CLI, 'gemini', [`${B}-9-zeta`, 'mine-1'], E))).toEqual([[`${B}-2.5-pro`, false, false], [`${B}-9-zeta`, true, false], ['mine-1', false, true]]);
  });
  it('removing a custom id drops its row (the saved list is the source)', () => {
    expect(view(buildModelMenu(CLI, 'gemini', nextCustomList(['mine-1', 'mine-2'], { remove: 'mine-1' }), []))).toEqual([[`${B}-2.5-pro`, false, false], ['mine-2', false, true]]);
  });
  it('the shipped list names only verified, well-formed entries and no duplicates', () => {
    const ids = MODELS.early.gemini.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const e of MODELS.early.gemini) expect(e.name).not.toBe('');
  });
});

describe('ticket 166: the turn footer names the model that really answered', () => {
  const G = MODELS.gemini.brands[0]![0];
  const list = [{ value: MODELS.autoAlias, displayName: 'Auto' }, { value: `${G}-3.8-flash`, displayName: `${G}-3.8-flash` }, { value: `${G}-3.1-pro-preview`, displayName: `${G}-3.1-pro-preview` }];
  it('Gemini on Auto says "Auto → <model>"', () => {
    expect(turnModelText({ model: `${G}-3.8-flash`, requestedModel: MODELS.autoAlias }, list, 'gemini')).toBe('Default model → Gemini 3.8 Flash');
    expect(turnModelText({ model: `${G}-3.8-flash`, requestedModel: 'auto-gemini-3' }, list, 'gemini')).toBe('Default model → Gemini 3.8 Flash');
  });
  it('an explicit pick that ran is just its name; one that did not shows both', () => {
    expect(turnModelText({ model: `${G}-3.8-flash`, requestedModel: `${G}-3.8-flash` }, list, 'gemini')).toBe('Gemini 3.8 Flash');
    expect(turnModelText({ model: `${G}-3.8-flash`, requestedModel: `${G}-3.1-pro-preview` }, list, 'gemini')).toBe('Gemini 3.1 Pro · Preview → Gemini 3.8 Flash');
  });
  it('Claude on its default alias shows only the model; no model recorded shows nothing', () => {
    const claude = [{ value: 'default', displayName: 'Default', resolvedModel: 'fam-a-5-5', isDefault: true }, { value: 'fam-a', displayName: 'Fam A 5.5', resolvedModel: 'fam-a-5-5' }];
    expect(turnModelText({ model: 'fam-a-5-5', requestedModel: 'default' }, claude, 'claude')).toBe('Fam A 5.5');
    expect(turnModelText({ model: 'fam-a-5-5', requestedModel: 'fam-a' }, claude, 'claude')).toBe('Fam A 5.5'); // the alias resolves to the same model
    expect(turnModelText({ requestedModel: 'auto' }, list, 'gemini')).toBeUndefined();
  });
});

describe('Cursor model menu', () => {
  it('its first row is Auto · included, resolving to an included model (never Cursor\'s router)', () => {
    const menu = buildModelMenu([m('composer-x', 'Composer X', { description: 'Included in your plan' }), m('gpt-x', 'GPT X', { description: 'Billed per token' })], 'cursor');
    expect(menu.provider).toBe('cursor');
    expect(menu.providerLabel).toBe('Cursor');
    expect(menu.auto.label).toBe(MODELS.cursorAutoLabel); // IDX-470: "Auto · included", only because an included model is listed
    expect(menu.auto.description).toBe(MODELS.autoHint.cursor('Composer X'));
    expect(menu.rows.map((r) => r.value)).toEqual(['composer-x', 'gpt-x']);
    expect(menu.rows[1]).toMatchObject({ billing: 'billed', description: `\`gpt-x\` · ${MODELS.noCliDescription(MODELS.providerLabel.cursor)}`, unsourced: true });
  });
});

describe('ticket 1651 the chip names the model that ran', () => {
  const usage = { model: 'fam-b-5-1', requestedModel: 'fam-a-5-1' };
  it('claude: the CLI answered on another model than the chat asks for', () => {
    expect(modelInUseSwap('claude', 'fam-a-5-1', usage, LIST)).toEqual({ asked: 'Fam A 5.1', ran: 'Fam B 5.1' });
  });
  it('claude: a model picked after that reply is the chip\'s word, not the old fallback', () => {
    expect(modelInUseSwap('claude', 'fam-c-4-6', usage, LIST)).toBeNull();
  });
  it('the default alias and the same model are never a swap; other agents are left alone', () => {
    expect(modelInUseSwap('claude', MODELS.defaultAlias, { model: 'fam-b-5-1', requestedModel: MODELS.defaultAlias }, LIST)).toBeNull();
    expect(modelInUseSwap('claude', 'fam-a-5-1', { model: 'fam-a-5-1', requestedModel: 'fam-a-5-1' }, LIST)).toBeNull();
    expect(modelInUseSwap('grok', 'fam-a-5-1', usage, LIST)).toBeNull();
    expect(modelInUseSwap('claude', 'fam-a-5-1', { requestedModel: 'fam-a-5-1' }, LIST)).toBeNull();
  });
});
