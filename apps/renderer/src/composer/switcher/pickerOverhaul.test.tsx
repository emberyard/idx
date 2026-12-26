import { MODEL_SWITCHER } from '#config';
import { COMPOSER_PICKERS } from '@idx/protocol/config-pickers';
import { screen, waitFor, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo } from '../../host/rpc';
import { createFakeHost } from '../../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../../test/fixtures';
import { openModelTray, MODEL_WORD } from '../../test/modelTray';
import { renderWithIdx } from '../../test/render';
import { sanitizePrefs, usePrefs } from '../../theme/prefs';
import { Composer } from '../Composer';
import { providerRows, providerSplit, type PickRow } from './switcherModel';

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
});

describe('the picker with an agent of very many models', () => {
  it('IDX-2057: a started OpenCode chat opens on its models by provider, each place short with "Show all N"; 200 models are not drawn at once', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    await user.click(await screen.findByRole('button', { name: MODEL_WORD }));
    const tray = await screen.findByRole('dialog', { name: C.label });
    await waitFor(() => expect(heads(tray)).toEqual([C.searchLabel, 'OpenCode \u00b7 free', 'Lumen', 'Orbit', 'Venus'])); // the first is the agent's Default row, in no group
    expect(within(tray).getAllByRole('option').length).toBeLessThan(25);
    expect(within(tray).getByRole('option', { name: rowRe(COMPOSER_PICKERS.places.showAll(200)) })).toBeInTheDocument();
    expect((tray.querySelector('[data-model-tray]') as HTMLElement).getAttribute('style')).toMatch(/\bheight: min\(\d+px, 70vh/); // a long list has the whole room from the start
    const counts = Array.from(tray.querySelectorAll('[data-place]')).map((b) => b.textContent);
    expect(counts).toEqual(['All211', 'Free1', 'Lumen4', 'Orbit6', 'Venus200']); // beam-free: OpenCode's own, known free
  });

  it('IDX-2057: choosing a place, or "Show all", lists all of it', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    const tray = await openModelTray(user);
    await user.click(await within(tray).findByRole('option', { name: rowRe(COMPOSER_PICKERS.places.showAll(6)) }));
    expect(within(tray).getByRole('option', { name: rowRe('Orb 5') })).toBeInTheDocument();
    await user.click(tray.querySelector('[data-place="other:venus"]') as HTMLElement);
    expect(heads(tray)).toEqual(['Venus']);
    expect(within(tray).getAllByRole('option')).toHaveLength(200);
  });

  it('typing filters across the 200 models and the provider name: grouped by place, and the counts follow', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    const tray = await openModelTray(user);
    await user.type(within(tray).getByRole('combobox'), 'venus 17');
    await waitFor(() => expect(heads(tray)).toEqual(['Venus']));
    expect(within(tray).getAllByRole('option').length).toBeLessThan(40);
    expect(within(tray).getAllByRole('option').some((o) => /Model 17\b/.test(o.textContent ?? ''))).toBe(true);
    expect(tray.querySelector('[data-place="other:orbit"]')).toBeDisabled(); // nothing left there: dimmed, not removed
  });

  it('keyboard: arrows reach "Show all", Enter opens it, Enter on a model picks it and the chip names it', async () => {
    const { user, store } = renderWithIdx(<Composer />, { client: host(), state: draft('oc', 'orbit/orb-1') });
    const tray = await openModelTray(user);
    const search = within(tray).getByRole('combobox');
    const active = () => tray.querySelector('[role="option"][aria-selected="true"]')?.textContent ?? '';
    await waitFor(() => expect(active()).toContain('Orb 1'));
    for (let i = 0; i < 20 && active() !== COMPOSER_PICKERS.places.showAll(200); i++) await user.keyboard('{ArrowDown}');
    expect(active()).toBe(COMPOSER_PICKERS.places.showAll(200));
    expect(search).toHaveFocus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(within(tray).getAllByRole('option').length).toBeGreaterThan(200));
    await user.keyboard('{ArrowDown}{Enter}');
    await waitFor(() => expect(String(store.getState().draft.model)).not.toBe('orbit/orb-1'));
    await user.keyboard('{Escape}');
    expect(await screen.findByRole('button', { name: /^Agent, account, model and effort: / })).toBeInTheDocument();
  });
});

describe('favourites and recent on top', () => {
  it('IDX-2057: favourites first, then the agent\'s other models; no Recent group; works in a started chat too', async () => {
    usePrefs.setState(sanitizePrefs({ pinnedModels: ['haiku'], recentModelIds: ['sonnet', 'haiku', 'opus'] }));
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('personal', 'opus') });
    await user.click(await screen.findByRole('button', { name: MODEL_WORD }));
    const tray = await screen.findByRole('dialog', { name: C.label });
    await waitFor(() => expect(heads(tray)).toContain('Favourites'));
    expect(heads(tray)).toEqual(['Favourites', 'Claude']);
    const group = (name: string) => within(tray).getByRole('group', { name });
    expect(within(group('Favourites')).getAllByRole('option').map((o) => o.textContent)).toEqual([expect.stringMatching(/^Fam H 5\.5/)]);
    expect(within(tray).getAllByRole('option').filter((o) => /^Fam H/.test(o.textContent ?? ''))).toHaveLength(1); // listed once
  });

  it('a new chat lists the agent in use; the others are in the left column', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft('oc', 'orbit/orb-1') });
    await user.click(await screen.findByRole('button', { name: MODEL_WORD }));
    const tray = await screen.findByRole('dialog', { name: C.label });
    await waitFor(() => expect(heads(tray).length).toBeGreaterThan(0));
    expect(heads(tray)).not.toContain('Claude');
    expect(Array.from(tray.querySelectorAll('[data-agent-option]')).map((b) => b.getAttribute('aria-label'))).toEqual(['Favourites', 'Claude', 'OpenCode']);
  });
});

describe('no effort strip in the model list', () => {
  it('ticket 1830: the list never draws an effort line (Effort is its own word)', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: draft('personal', 'opus') });
    const tray = await openModelTray(user);
    expect(tray.querySelector('[data-switch-options]')).toBeNull();
    expect(tray.querySelector('[data-model-scroll] [role=radiogroup]')).toBeNull(); // ticket 1953: effort sits at the foot, never among the models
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

  it('a long list: every row of a place carries its company mark', async () => {
    const saved = LISTS.oc;
    LISTS.oc = [
      ...Array.from({ length: 31 }, (_, i) => m(`openai/gpt-${i}`, `OpenAI/GPT ${i}`)),
      ...Array.from({ length: 3 }, (_, i) => m(`anthropic/claude-${i}`, `Anthropic/Claude ${i}`)),
      ...Array.from({ length: 3 }, (_, i) => m(`orbit/orb-${i}`, `Orbit/Orb ${i}`)),
    ];
    const { user } = renderWithIdx(<Composer />, { client: host(), state: startedOn('oc', 'orbit/orb-1') });
    const tray = await openModelTray(user);
    const row = (name: RegExp) => within(tray).getAllByRole('option').find((o) => name.test(o.textContent ?? ''));
    await waitFor(() => expect(row(/GPT 30\b/)).toBeDefined());
    expect(row(/GPT 30\b/)?.querySelector('[data-provider-mark="openai"]')).not.toBeNull();
    expect(row(/Claude 2\b/)?.querySelector('[data-provider-mark="anthropic"]')).not.toBeNull();
    expect(row(/Orb 2\b/)?.querySelector('[data-provider-mark="generic"]')).not.toBeNull();
    LISTS.oc = saved!;
  });
});
