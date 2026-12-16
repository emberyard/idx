import { MODEL_SWITCHER } from '#config';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { openModelTray } from '../../test/modelTray';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { providerRows, providerSplit, recentRows, type PickRow } from './switcherModel';

/** IDX-1657: favourites and recent on top, one provider layer for an agent with very many models, one-line effort, keyboard. Invented names. */
const C = MODEL_SWITCHER.copy;
const m = (value: string, displayName: string, extra: Partial<ModelInfo> = {}): ModelInfo => ({ value, displayName, ...extra } as ModelInfo);
/** An OpenCode-like agent: 4 providers, one of them with 200 models. */
const BIG: ModelInfo[] = [
  ...Array.from({ length: 200 }, (_, i) => m(`venus/model-${i}`, `Venus/Model ${i}`)),
  ...Array.from({ length: 6 }, (_, i) => m(`orbit/orb-${i}`, `Orbit/Orb ${i}`)),
  ...Array.from({ length: 4 }, (_, i) => m(`lumen/lum-${i}`, `Lumen/Lum ${i}`)),
  m('beam-free', 'OpenCode/Beam Free'),
];
const CLAUDE = [m('opus', 'Fam A 5.5', { supportsEffort: true, effortLevels: ['low', 'high'] as never }), m('haiku', 'Fam H 5.5'), m('sonnet', 'Fam S 5.5')];
const LISTS: Record<string, ModelInfo[]> = { personal: CLAUDE, oc: BIG };
let chatAccount = 'personal'; // the account the chat in front runs on (what `session.models` answers for)
const profiles = [
  makeProfile({ id: 'personal', label: 'Personal' }),
  makeProfile({ id: 'oc', label: 'OpenCode', provider: 'opencode' as never, kind: 'opencode-default' as never }),
];
const host = () => createFakeHost({
  'account.models': (p: { id: string }) => ({ models: LISTS[p.id] ?? [], source: 'cli' }),
  'session.models': () => LISTS[chatAccount] ?? CLAUDE,
} as never);
const base = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) }, profiles };
const draft = (profileId: string, model: string) => (chatAccount = profileId, { ...base, activeSessionByProject: { p1: null }, draft: { model, mode: 'ask' as const, profileId } }) as never;
const startedOn = (profileId: string, model: string) => (chatAccount = profileId, { ...base, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', model, profileId, kind: (profileId === 'oc' ? 'opencode' : 'claude') as never }) } }) as never;
const heads = (tray: HTMLElement) => Array.from(tray.querySelectorAll('[role="group"][aria-label]')).map((g) => g.getAttribute('aria-label'));
const rowRe = (name: string) => new RegExp(`^${name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}`);

beforeEach(() => { usePrefs.setState(sanitizePrefs({})); chatAccount = 'personal'; });

describe('pure rules', () => {
  const row = (value: string, label: string): PickRow => ({ key: `a:${value}`, accountId: 'a', agent: 'opencode', cliName: 'OpenCode', accountLabel: 'A', value, label, tags: [], auto: false, custom: false, billed: false });
  it('a provider is the part of the name before the slash; the agent\'s own prefix still reads as a name', () => {
    expect(providerSplit(row('x/y', 'Venice/DeepSeek V4'))).toEqual({ provider: 'Venice', name: 'DeepSeek V4' });
    expect(providerSplit(row('venice/deepseek', 'deepseek'))).toEqual({ provider: 'venice', name: 'deepseek' });
    expect(providerSplit(row('plain', 'Plain'))).toBeNull();
  });
  it('a short list, or one provider, gets no layer; a long one lists providers with their count, open ones with their models', () => {
    const short = Array.from({ length: 5 }, (_, i) => row(`a/${i}`, `A/${i}`));
    expect(providerRows(short, 'opencode', 'OpenCode', 'a', 30, () => true)).toBeNull();
    const long = [...Array.from({ length: 31 }, (_, i) => row(`a/${i}`, `Alpha/${i}`))];
    expect(providerRows(long, 'opencode', 'OpenCode', 'a', 30, () => true)).toBeNull(); // one provider only
    const two = [...long, row('b/1', 'Beta/1')];
    const closed = providerRows(two, 'opencode', 'OpenCode', 'a', 30, () => false)!;
    expect(closed.map((r) => [r.label, r.header?.count])).toEqual([['Alpha', 31], ['Beta', 1]]);
    expect(providerRows(two, 'opencode', 'OpenCode', 'a', 30, (p) => p === 'Beta')!.map((r) => r.header ? r.label : r.value)).toEqual(['Alpha', 'Beta', 'b/1']);
  });
  it('recent rows follow the recent order, skip what is drawn above and stop at the cap', () => {
    const a = [row('one', 'One'), row('two', 'Two'), row('three', 'Three')];
    const groups = [{ agent: 'opencode', name: 'OpenCode', ready: true, accounts: [{ id: 'a' }] }] as never;
    const out = recentRows(new Map([['a', a]]), groups, ['three', 'one', 'two'], 'a', new Set(['a:one']), 2);
    expect(out.map((r) => r.value)).toEqual(['three', 'two']);
  });
});

describe('the picker with an agent of very many models', () => {
  it('a started OpenCode chat opens on its own agent only, newest few, with "All OpenCode models"; 200 models are not drawn at once', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    await user.click(await screen.findByRole('button', { name: /^Model: / }));
    const tray = await screen.findByRole('dialog', { name: C.label });
    await waitFor(() => expect(within(tray).getAllByRole('option').length).toBeGreaterThan(0));
    expect(heads(tray)[0]).toBe('OpenCode'); // ticket 1752: a provider's models sit under their own heading after it
    expect(within(tray).getAllByRole('option').length).toBeLessThanOrEqual(MODEL_SWITCHER.starredAcross + 8);
    expect(within(tray).getByRole('button', { name: /^All OpenCode models$/ })).toBeInTheDocument();
  });

  it('"All models" lists providers with counts, collapsed except the one holding the model in use; a click opens one in place', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    const tray = await openModelTray(user);
    expect((tray.querySelector('[data-model-tray]') as HTMLElement).getAttribute('style')).toMatch(/\bheight: min\(\d+px, 70vh/); // a long list has the whole room from the start (not the few rows it opened with)
    const names = within(tray).getAllByRole('option').map((o) => o.textContent ?? '');
    expect(names.some((t) => /^Venus/.test(t) && t.includes('200 models'))).toBe(true);
    expect(names.some((t) => /^Lumen/.test(t) && t.includes('4 models'))).toBe(true);
    // Orbit holds the model in use: open, its models listed without the provider name; the 200 of Venus stay closed.
    expect(within(tray).queryAllByRole('option', { name: /^Model 1\b/ })).toHaveLength(0);
    expect(within(tray).getByRole('option', { name: rowRe('Orb 1') })).toBeInTheDocument();
    expect(within(tray).getAllByRole('option').length).toBeLessThan(25);
    await user.click(within(tray).getByRole('option', { name: /^Venus/ }));
    expect(within(tray).getAllByRole('option').length).toBeGreaterThan(200);
    await user.click(within(tray).getByRole('option', { name: /^Venus/ }));
    expect(within(tray).getAllByRole('option').length).toBeLessThan(25);
  });

  it('typing filters across the 200 models and the provider name: grouped under the agent, with a count', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    const tray = await openModelTray(user);
    await user.type(within(tray).getByRole('combobox'), 'venus 17');
    await waitFor(() => expect(within(tray).getAllByRole('option').length).toBeGreaterThan(0));
    expect(within(tray).getAllByRole('option').length).toBeLessThan(40);
    expect(within(tray).getAllByRole('option').some((o) => /Model 17\b/.test(o.textContent ?? ''))).toBe(true);
    expect(heads(tray)).toEqual(['OpenCode \u00b7 Venus']); // ticket 1752: the provider is the heading
  });

  it('keyboard: arrows reach a provider line, → opens it, Enter on a model picks it and the chip names it', async () => {
    const client = host();
    const { user, store } = renderWithIdx(<Composer />, { client, state: draft('oc', 'orbit/orb-1') });
    const tray = await openModelTray(user);
    const search = within(tray).getByRole('combobox');
    // the model in use (Orb 1) sits in the open Orbit, listed first; Orb 0, the Lumen line, then the Venus line (closed)
    await user.keyboard('{ArrowDown}{ArrowDown}{ArrowDown}');
    expect(search).toHaveFocus();
    const active = () => tray.querySelector('[role="option"][aria-selected="true"]')?.textContent ?? '';
    await waitFor(() => expect(active()).toMatch(/^Venus/));
    await user.keyboard('{ArrowRight}');
    await waitFor(() => expect(within(tray).getAllByRole('option').length).toBeGreaterThan(200));
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(String(store.getState().draft.model)).toMatch(/^venus\/model-/));
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('button', { name: /^Model: .*Model \d+/ })).toBeInTheDocument(); // the chip names the chosen model (IDX-1671)
  });
});

describe('favourites and recent on top', () => {
  it('Starred first, then Recent (not repeating a starred model), then the agent in use; works in a started chat too', async () => {
    usePrefs.setState(sanitizePrefs({ pinnedModels: ['haiku'], recentModelIds: ['sonnet', 'haiku', 'opus'] }));
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('personal', 'opus') });
    await user.click(await screen.findByRole('button', { name: /^Model: / }));
    const tray = await screen.findByRole('dialog', { name: C.label });
    await waitFor(() => expect(heads(tray)).toContain('Starred'));
    expect(heads(tray)).toEqual(['Starred', 'Recent', 'Claude']);
    const group = (name: string) => within(tray).getByRole('group', { name });
    expect(within(group('Starred')).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringMatching(/^Fam H 5\.5/)]);
    expect(within(group('Recent')).getAllByRole('option').map((o) => o.textContent?.slice(0, 9))).toEqual(['Fam S 5.5', 'Fam A 5.5']);
    expect(within(tray).getAllByRole('option').filter((o) => /^Fam H/.test(o.textContent ?? ''))).toHaveLength(1); // listed once
  });

  it('a new chat lists the agent in use, and only it (ticket 1707: the Harness picker holds the others)', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft('oc', 'orbit/orb-1') });
    await user.click(await screen.findByRole('button', { name: /^Model: / }));
    const tray = await screen.findByRole('dialog', { name: C.label });
    await waitFor(() => expect(heads(tray).length).toBeGreaterThan(0));
    expect(heads(tray)[0]).toBe('OpenCode'); // ticket 1752: a provider's models sit under their own heading after it
  });
});

describe('one-line effort', () => {
  it('the effort row names its model and offers the levels in one line; a model without effort draws nothing', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft('personal', 'opus') });
    const tray = await openModelTray(user);
    const line = tray.querySelector('[data-switch-options]') as HTMLElement;
    expect(within(line).getByRole('radiogroup', { name: C.effort })).toBeInTheDocument();
    expect(line.querySelector('[data-effort-model]')!.textContent).toBe('Fam A 5.5');
    await user.click(within(tray).getByRole('option', { name: rowRe('Fam H 5.5') }));
    await waitFor(() => expect(tray.querySelector('[data-switch-options]')).toBeNull());
  });
});

/** Ticket 1674: an OpenCode list of many companies shows each model's company, never the OpenCode mark on every line. */
describe('company marks in the picker', () => {
  const MANY: ModelInfo[] = [
    m('openai/gpt-5.5', 'OpenAI/GPT 5.5'), m('anthropic/claude-opus-5', 'Anthropic/Opus 5'), m('google/gemini-3-pro', 'Google/Gemini 3 Pro'),
    m('xai/grok-5', 'xAI/Grok 5'), m('mistral/mistral-large-4', 'Mistral/Large 4'), m('deepseek/deepseek-v4', 'DeepSeek/V4'),
    m('orbit/orb-1', 'Orbit/Orb 1'), m('beam-free', 'OpenCode/Beam Free'),
  ];
  it('each row and each provider line carries its company; an unknown company is neutral; the agent\'s own model keeps the agent mark', async () => {
    const saved = LISTS.oc;
    LISTS.oc = MANY;
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    const tray = await openModelTray(user);
    const marks = () => Array.from(tray.querySelectorAll('[data-provider-mark]')).map((n) => n.getAttribute('data-provider-mark'));
    await waitFor(() => expect(marks().length).toBeGreaterThan(0));
    for (const name of ['openai', 'anthropic', 'google', 'xai', 'mistral', 'dsh', 'generic']) expect(marks()).toContain(name);
    const rows = within(tray).getAllByRole('option');
    // the OpenCode mark only on the agent's own model and the group heading, never on the other companies' lines
    const own = rows.find((o) => /Beam Free/.test(o.textContent ?? ''));
    expect(own?.querySelector('[data-brand-icon="opencode"]')).not.toBeNull();
    const openai = rows.find((o) => /GPT 5\.5/.test(o.textContent ?? ''));
    expect(openai?.querySelector('[data-brand-icon="openai"]')).not.toBeNull();
    expect(openai?.querySelector('[data-brand-icon="opencode"]')).toBeNull();
    LISTS.oc = saved!;
  });

  it('a long list: each provider line carries its company mark (collapsed lines too)', async () => {
    const saved = LISTS.oc;
    LISTS.oc = [
      ...Array.from({ length: 31 }, (_, i) => m(`openai/gpt-${i}`, `OpenAI/GPT ${i}`)),
      ...Array.from({ length: 3 }, (_, i) => m(`anthropic/claude-${i}`, `Anthropic/Claude ${i}`)),
      ...Array.from({ length: 3 }, (_, i) => m(`orbit/orb-${i}`, `Orbit/Orb ${i}`)),
    ];
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    const tray = await openModelTray(user);
    const line = (name: RegExp) => within(tray).getAllByRole('option').find((o) => name.test(o.textContent ?? ''));
    await waitFor(() => expect(line(/^OpenAI/)).toBeDefined());
    expect(line(/^OpenAI/)?.querySelector('[data-provider-mark="openai"]')).not.toBeNull();
    expect(line(/^Anthropic/)?.querySelector('[data-provider-mark="anthropic"]')).not.toBeNull();
    expect(line(/^Orbit/)?.querySelector('[data-provider-mark="generic"]')).not.toBeNull();
    LISTS.oc = saved!;
  });
});
