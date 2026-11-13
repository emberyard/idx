import { CURSOR_CLI, MODEL_MENU, MODELS } from '#config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { Composer } from './Composer';
import { buildModelMenu, modelFamily, splitLatest } from './models';

/**
 * ticket 710: the Latest first model menu. Synthetic ids in the renderer cases (same SHAPES as the real lists: aliases resolving to the
 * newest of a family, dated older ids, effort / fast variants); the Cursor case reads the real capture of cursor-agent 2026.10.22.
 */

beforeEach(() => usePrefs.setState(sanitizePrefs({})));

describe('modelFamily (ticket 710)', () => {
  it('drops version numbers, variant words, date stamps and option brackets; never the first word', () => {
    expect(modelFamily('fam-opus-4-8-thinking-high-fast')).toEqual({ family: 'fam-opus', version: [4, 8] });
    expect(modelFamily('fam-opus-5-5[context=300k,effort=medium,fast=false]')).toEqual({ family: 'fam-opus', version: [5, 5] });
    expect(modelFamily('fam-haiku-4-5-20251001')).toEqual({ family: 'fam-haiku', version: [4, 5] });
    expect(modelFamily('gem-3.1-pro-preview-customtools')).toEqual({ family: 'gem-pro', version: [3, 1] });
    expect(modelFamily('gem-2.5-pro')).toEqual({ family: 'gem-pro', version: [2, 5] });
    expect(modelFamily('gx-4.7-build-fast')).toEqual({ family: 'gx-build', version: [4, 7] });
    expect(modelFamily('fast')).toEqual({ family: 'fast', version: null });
  });
});

/** The shape of Claude Code's `supportedModels()`: Default, four aliases on the newest models, then older explicit ids. */
const claudeList: ModelInfo[] = [
  { value: 'default', displayName: 'Default (recommended)', description: 'Fam A 5.5 · Best for everyday', resolvedModel: 'fam-a-5-5', isDefault: true },
  { value: 'fam-a', displayName: 'Fam A 5.5', description: 'Everyday work', resolvedModel: 'fam-a-5-5' },
  { value: 'fam-f', displayName: 'Fam F 5.1', description: 'Toughest work', resolvedModel: 'fam-f-5-1' },
  { value: 'fam-s', displayName: 'Fam S 5.5', description: 'Efficient', resolvedModel: 'fam-s-5-5' },
  { value: 'fam-h', displayName: 'Fam H 5.5', description: 'Fastest', resolvedModel: 'fam-h-5-5' },
  { value: 'fam-h-4-5-20251001', displayName: 'Fam H 4.5', description: 'Fastest', resolvedModel: 'fam-h-4-5-20251001' },
  { value: 'fam-s-5', displayName: 'Fam S 5', description: 'Routine', resolvedModel: 'fam-s-5' },
  { value: 'fam-a-5', displayName: 'Fam A 5', description: 'Everyday work', resolvedModel: 'fam-a-5' },
  { value: 'fam-f-5', displayName: 'Fam F 5', description: 'Hard tasks', resolvedModel: 'fam-f-5' },
  { value: 'fam-a-4-8', displayName: 'Fam A 4.8', description: 'Everyday work', resolvedModel: 'fam-a-4-8' },
  { value: 'fam-a-4-7', displayName: 'Fam A 4.7', description: 'Everyday work', resolvedModel: 'fam-a-4-7' },
];

describe('splitLatest (ticket 710)', () => {
  it('Claude-shaped list: the four aliases are Latest, every older id is under More, nothing is lost', () => {
    const menu = buildModelMenu(claudeList, 'claude');
    const { latest, more } = splitLatest(menu);
    expect(latest.map((r) => r.value)).toEqual(['fam-a', 'fam-f', 'fam-s', 'fam-h']);
    // menu order: families as the CLI first lists them, newest first inside a family
    expect(more.map((r) => r.value)).toEqual(['fam-a-5', 'fam-a-4-8', 'fam-a-4-7', 'fam-f-5', 'fam-s-5', 'fam-h-4-5-20251001']);
    expect(latest.length + more.length).toBe(menu.rows.length);
  });
  it('Grok-shaped list (`grok models` 1.0.70: two newest rows, the plain one and its build-fast twin, then two older versions)', () => {
    const list: ModelInfo[] = [
      { value: 'gx-4.7', displayName: 'GX 4.7' }, { value: 'gx-4.7-build-fast', displayName: 'GX 4.7 Fast' },
      { value: 'gx-4.6', displayName: 'GX 4.6' }, { value: 'gx-4.5', displayName: 'GX 4.5' },
    ];
    const { latest, more } = splitLatest(buildModelMenu(list, 'grok'));
    expect(latest.map((r) => r.value)).toEqual(['gx-4.7', 'gx-4.7-build-fast']);
    expect(more.map((r) => r.value)).toEqual(['gx-4.6', 'gx-4.5']);
  });
  it('a custom id is never part of the split (it keeps its own group)', () => {
    const menu = buildModelMenu([{ value: 'gem-3.8-flash', displayName: 'gem-3.8-flash' }, { value: 'gem-3-flash', displayName: 'gem-3-flash' }], 'gemini', ['my-own-id']);
    const { latest, more } = splitLatest(menu);
    expect([...latest, ...more].some((r) => r.value === 'my-own-id')).toBe(false);
  });
  it('the real cursor-agent 2026.10.22 list: only featured families, newest of each, in the table order, capped; every row kept once', () => {
    const file = join(__dirname, '..', '..', '..', '..', 'packages', 'adapter-cursor', 'src', 'fixtures', 'cursor-2026.10.22-session-new.json');
    const capture = JSON.parse(readFileSync(file, 'utf8')) as { result: { models: { availableModels: Array<{ modelId: string; name: string }> } } };
    const included = (id: string) => CURSOR_CLI.includedModelPatterns.some((p) => new RegExp(p, 'i').test(id));
    // The adapter drops Cursor's router row (`toModelOptions`), so the menu never sees it.
    const list: ModelInfo[] = capture.result.models.availableModels.filter((m) => !CURSOR_CLI.routerModelIds.includes(m.modelId.replace(/\[.*\]$/, ''))).map((m) => ({
      value: m.modelId, displayName: m.name, description: included(m.modelId) ? CURSOR_CLI.copy.includedBadge : CURSOR_CLI.copy.meteredBadge,
    }));
    const menu = buildModelMenu(list, 'cursor');
    const { latest, more } = splitLatest(menu);
    expect(latest.length).toBeGreaterThan(0);
    expect(latest.length).toBeLessThanOrEqual(MODEL_MENU.maxLatest.cursor);
    const fams = latest.map((r) => modelFamily(r.value).family);
    expect(fams.every((f) => MODEL_MENU.families.cursor.includes(f))).toBe(true);
    expect(fams).toEqual([...fams].sort((a, b) => MODEL_MENU.families.cursor.indexOf(a) - MODEL_MENU.families.cursor.indexOf(b)));
    const isNewer = (a: number[] | null, b: number[] | null): boolean => {
      if (!a || !b) return false;
      for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
      return false;
    };
    for (const r of latest) {
      const f = modelFamily(r.value);
      expect(menu.rows.filter((o) => modelFamily(o.value).family === f.family && isNewer(modelFamily(o.value).version, f.version))).toEqual([]);
    }
    expect(new Set([...latest, ...more].map((r) => r.value)).size).toBe(menu.rows.length);
    expect(more.length).toBeGreaterThan(latest.length); // most of the 45 rows are older versions or unfeatured families
  });
});

const state = (model: string | null, kind: 'claude' | 'cursor' = 'claude') => ({
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', path: '/work/idx' }) },
  activeSessionByProject: { p1: model === null ? null : 's1' },
  sessions: model === null ? {} : { s1: makeSession({ id: 's1', projectId: 'p1', model, profileId: kind === 'claude' ? 'personal' : 'cur', ...(kind === 'cursor' ? { kind: 'cursor' as const } : {}) }) },
  profiles: [kind === 'claude' ? makeProfile({ id: 'personal', label: 'Personal' }) : makeProfile({ id: 'cur', provider: 'cursor' })],
  draft: { model: null, mode: 'ask' as const, profileId: kind === 'claude' ? 'personal' : 'cur' },
});
const host = (list: ModelInfo[] = claudeList) => createFakeHost({ 'session.models': () => list });

describe('Searchable model menu (ticket 812)', () => {
  const names = () => screen.getAllByRole('menuitemcheckbox').map((e) => e.querySelector('[id$="-label"] > span')?.textContent ?? e.textContent);
  it('search stays on top, newest models come first, typing filters, Enter picks', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state('default') });
    await user.click(await screen.findByRole('button', { name: 'Model: Fam A 5.5' }));
    const menu = screen.getByRole('menu', { name: 'Model' });
    const box = within(menu).getByRole('searchbox', { name: MODEL_MENU.copy.searchLabel });
    expect(box).toHaveAttribute('placeholder', MODEL_MENU.copy.searchPlaceholder);
    expect(within(menu).getByText(MODEL_MENU.copy.latest)).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /More models/ })).toBeNull();
    expect(names().slice(0, 5)).toEqual(['Default model', 'Fam A 5.5', 'Fam F 5.1', 'Fam S 5.5', 'Fam H 5.5']);
    expect(names()).toContain('Fam A 4.8');
    await user.type(box, '4.8');
    expect(names()).toEqual(['Fam A 4.8']);
    await user.keyboard('{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.setModel', params: { sessionId: 's1', model: 'fam-a-4-8' } });
  });
  it('a chat already on an older model: the chip names it and the row is checked with the Older tag', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state('fam-a-4-7') });
    await user.click(await screen.findByRole('button', { name: 'Model: Fam A 4.7' }));
    const row = screen.getByRole('menuitemcheckbox', { name: /^Fam A 4\.7/ });
    expect(row).toHaveTextContent(`Fam A 4.7${MODEL_MENU.copy.olderTag}`);
    expect(row).toHaveAttribute('aria-checked', 'true');
    expect(screen.getByRole('menuitemcheckbox', { name: 'Default model' })).toHaveAttribute('aria-checked', 'false');
  });
  it('arrow keys move through the filtered rows', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state('fam-a-5') });
    await user.click(await screen.findByRole('button', { name: 'Model: Fam A 5' }));
    const menu = screen.getByRole('menu', { name: 'Model' });
    const box = within(menu).getByRole('searchbox');
    await user.type(box, '4.');
    await user.keyboard('{ArrowDown}');
    const marked = menu.querySelector('[data-active]');
    expect(marked?.textContent).toMatch(/Fam A 4\.7/);
  });
  it('Settings off: one flat list with every model, search still there, no More row', async () => {
    usePrefs.getState().update({ latestModelsFirst: false });
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state('default') });
    await user.click(await screen.findByRole('button', { name: 'Model: Fam A 5.5' }));
    expect(screen.getAllByRole('menuitemcheckbox')).toHaveLength(claudeList.length);
    expect(screen.getByRole('searchbox', { name: MODEL_MENU.copy.searchLabel })).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /More models/ })).toBeNull();
  });
  it('Claude: an effort row sits at the bottom and opens the same levels', async () => {
    const list: ModelInfo[] = claudeList.map((m, i) => i === 1 ? { ...m, supportsEffort: true, effortLevels: ['low', 'medium', 'high'] } : m);
    const client = host(list);
    const { user } = renderWithIdx(<Composer />, { client, state: state('fam-a') });
    await user.click(await screen.findByRole('button', { name: 'Model: Fam A 5.5' }));
    const effort = screen.getByRole('menuitem', { name: MODEL_MENU.copy.effortRow });
    expect(effort).toHaveTextContent('Default');
    expect(effort).toHaveAttribute('data-pin', 'end');
    await user.click(effort);
    await user.click(screen.getByRole('menuitemcheckbox', { name: 'High' }));
    expect(client.calls.some((c) => c.method === 'session.setChatOptions' && (c.params as { effort?: string }).effort === 'high')).toBe(true);
  });
  it('Cursor: billed rows keep their Billed tag; Included and Billed groups are in the same list', async () => {
    const list: ModelInfo[] = [
      { value: 'composer-9[fast=true]', displayName: 'composer-9', description: CURSOR_CLI.copy.includedBadge },
      { value: 'composer-8', displayName: 'composer-8', description: CURSOR_CLI.copy.includedBadge },
      { value: 'claude-opus-9-1[effort=high]', displayName: 'claude-opus-9-1', description: CURSOR_CLI.copy.meteredBadge },
      { value: 'claude-opus-9[effort=high]', displayName: 'claude-opus-9', description: CURSOR_CLI.copy.meteredBadge },
      { value: 'zz-unfeatured-3', displayName: 'zz-unfeatured-3', description: CURSOR_CLI.copy.meteredBadge },
    ];
    const { user } = renderWithIdx(<Composer />, { client: createFakeHost({ 'session.models': () => list, 'account.models': () => ({ models: list, source: 'acp' as const, modes: ['agent', 'plan', 'ask'], at: Date.now() }) }), state: state(null, 'cursor') });
    await user.click(await screen.findByRole('button', { name: 'Model: composer-8' }));
    expect(screen.getByRole('menuitemcheckbox', { name: /^claude-opus-9-1/ })).toHaveTextContent(`claude-opus-9-1${MODELS.cursorGroups.billedTag}`);
    expect(screen.getByRole('menuitemcheckbox', { name: /^composer-9/ })).not.toHaveTextContent(MODELS.cursorGroups.billedTag);
    const menu = screen.getByRole('menu', { name: 'Model' });
    expect(within(menu).getByText(MODELS.cursorGroups.included)).toBeInTheDocument();
    expect(within(menu).getByText(MODELS.cursorGroups.billed)).toBeInTheDocument();
    expect(screen.queryByRole('menuitem', { name: /^Effort:/ })).toBeNull();
    expect(screen.getAllByRole('menuitemcheckbox').map((e) => e.querySelector('[id$="-label"] span')?.textContent)).toEqual(['Default model', 'composer-9', 'claude-opus-9-1', 'composer-8', 'claude-opus-9', 'zz-unfeatured-3']);
  });
});

describe('IDX-1183 UX-04: sort tabs only when there is a list to sort', () => {
  it('a short list (fewer than the minimum) has no Recent / Most used / A-Z tabs while searching; a long one does', async () => {
    const short: ModelInfo[] = [
      { value: 'default', displayName: 'Default (recommended)', description: 'Fam A 5.5', resolvedModel: 'fam-a-5-5', isDefault: true },
      { value: 'fam-a', displayName: 'Fam A 5.5', description: 'Everyday work', resolvedModel: 'fam-a-5-5' },
    ];
    const one = renderWithIdx(<Composer />, { client: host(short), state: state('default') });
    await one.user.click(await screen.findByRole('button', { name: /^Model: / }));
    expect(within(screen.getByRole('menu', { name: 'Model' })).queryByRole('searchbox')).toBeNull();
    expect(screen.queryByRole('group', { name: MODEL_MENU.copy.sortLabel })).toBeNull();
    one.unmount();
    const many = renderWithIdx(<Composer />, { client: host(), state: state('default') });
    await many.user.click(await screen.findByRole('button', { name: /^Model: / }));
    await many.user.type(within(screen.getByRole('menu', { name: 'Model' })).getByRole('searchbox'), 'fam');
    expect(screen.getByRole('group', { name: MODEL_MENU.copy.sortLabel })).toBeInTheDocument();
  });
});
