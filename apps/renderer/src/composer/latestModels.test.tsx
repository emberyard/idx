import { CURSOR_CLI, MODEL_MENU, MODEL_SWITCHER, MODELS } from '#config';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { ModelInfo } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { openModelTray, trayRow, trayRows } from '../test/modelTray';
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

describe('Searchable model list in the one picker (tickets 812, 1266)', () => {
  /** The name of each row as drawn (the label, without the second words, tags or shortcut). */
  const names = (tray: HTMLElement) => trayRows(tray).map((e) => e.querySelector('[data-option-title]')?.textContent ?? e.textContent);
  it('search is focused on open, newest models come first, typing filters, Enter picks', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state('default') });
    const tray = await openModelTray(user, 'Model: Fam A 5.5');
    const box = within(tray).getByRole('combobox', { name: MODEL_SWITCHER.copy.searchLabel });
    expect(box).toHaveFocus();
    expect(box).toHaveAttribute('placeholder', MODEL_SWITCHER.copy.searchPlaceholder);
    expect(within(tray).getByText(MODEL_MENU.copy.latest)).toBeInTheDocument();
    expect(names(tray).slice(0, 5)).toEqual(['Default model', 'Fam A 5.5 (default)', 'Fam F 5.1', 'Fam S 5.5', 'Fam H 5.5']);
    expect(names(tray)).toContain('Fam A 4.8');
    await user.type(box, '4.8');
    expect(names(tray)).toEqual(['Fam A 4.8']);
    await user.keyboard('{Enter}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.setModel', params: { sessionId: 's1', model: 'fam-a-4-8' } });
  });
  it('a chat already on an older model: the chip names it and the row is ticked with the Older tag', async () => {
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state('fam-a-4-7') });
    const tray = await openModelTray(user, 'Model: Fam A 4.7');
    const row = trayRow(tray, /^Fam A 4\.7/);
    expect(row).toHaveTextContent(MODEL_MENU.copy.olderTag);
    expect(within(row).getByLabelText(MODEL_SWITCHER.copy.current)).toBeInTheDocument();
    expect(within(trayRow(tray, /^Default model/)).queryByLabelText(MODEL_SWITCHER.copy.current)).toBeNull();
  });
  it('arrow keys move through the filtered rows; Cmd+1 picks the first', async () => {
    const client = host();
    const { user } = renderWithIdx(<Composer />, { client, state: state('fam-a-5') });
    const tray = await openModelTray(user, 'Model: Fam A 5');
    await user.type(within(tray).getByRole('combobox'), '4.');
    await user.keyboard('{ArrowDown}');
    expect(within(tray).getByRole('option', { selected: true })).toHaveTextContent(/Fam A 4\.7/);
    await user.keyboard('{Meta>}1{/Meta}');
    expect(client.calls.at(-1)).toEqual({ method: 'session.setModel', params: { sessionId: 's1', model: 'fam-a-4-8' } });
  });
  it('Settings off: one flat list with every model, search still there', async () => {
    usePrefs.getState().update({ latestModelsFirst: false });
    const { user } = renderWithIdx(<Composer />, { client: host(), state: state('default') });
    const tray = await openModelTray(user, 'Model: Fam A 5.5');
    expect(trayRows(tray)).toHaveLength(claudeList.length);
    expect(within(tray).getByRole('combobox', { name: MODEL_SWITCHER.copy.searchLabel })).toBeInTheDocument();
  });
  it('Claude: the options column lists the highlighted model’s levels and sets them', async () => {
    const list: ModelInfo[] = claudeList.map((m, i) => i === 1 ? { ...m, supportsEffort: true, effortLevels: ['low', 'medium', 'high'] } : m);
    const client = host(list);
    const { user, store } = renderWithIdx(<Composer />, { client, state: { ...state(null), draft: { ...state(null).draft, model: 'fam-a' } } as never }); // a new chat: the pick lands in the draft at once
    const tray = await openModelTray(user, 'Model: Fam A 5.5');
    const options = within(tray).getByRole('radiogroup', { name: MODEL_SWITCHER.copy.effort });
    expect(within(options).getAllByRole('radio').map((b) => b.textContent)).toEqual(['Low', 'Medium', 'High']);
    // ticket 1388: the row is the model in use's. Hovering another model changes nothing; picking one without levels dims the row (it stays); picking back restores it.
    await user.hover(trayRow(tray, /^Fam F 5\.1/));
    expect(within(tray).getByRole('radiogroup', { name: MODEL_SWITCHER.copy.effort })).toBeInTheDocument();
    await user.click(trayRow(tray, /^Fam F 5\.1/));
    await vi.waitFor(() => expect(tray.querySelector('[data-effort-none]')).not.toBeNull());
    expect(within(tray).queryByRole('radiogroup', { name: MODEL_SWITCHER.copy.effort })).toBeNull();
    await user.click(trayRow(tray, /^Fam A 5\.5/));
    await vi.waitFor(() => expect(within(tray).getByRole('radiogroup', { name: MODEL_SWITCHER.copy.effort })).toBeInTheDocument());
    await user.click(within(within(tray).getByRole('radiogroup', { name: MODEL_SWITCHER.copy.effort })).getByRole('radio', { name: /^High/ }));
    await vi.waitFor(() => expect(store.getState().draft.chatOptions?.effort).toBe('high'));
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
    const tray = await openModelTray(user, 'Model: composer-8');
    expect(trayRow(tray, /^claude-opus-9-1/)).toHaveTextContent(`claude-opus-9-1${MODELS.cursorGroups.billedTag}`);
    expect(trayRow(tray, /^composer-9/)).not.toHaveTextContent(MODELS.cursorGroups.billedTag);
    expect(within(tray).getByText(MODELS.cursorGroups.included)).toBeInTheDocument();
    expect(within(tray).getByText(MODELS.cursorGroups.billed)).toBeInTheDocument();
    expect(names(tray)).toEqual(['Default model', 'composer-9', 'claude-opus-9-1', 'composer-8 (default)', 'claude-opus-9', 'zz-unfeatured-3']);
  });
});

describe('ticket 1379: sorting lives in the filter menu, never a row of tabs over the list', () => {
  it('no sort tabs over the list; the filter button holds Recent / Most used / A–Z', async () => {
    const short: ModelInfo[] = [
      { value: 'default', displayName: 'Default (recommended)', description: 'Fam A 5.5', resolvedModel: 'fam-a-5-5', isDefault: true },
      { value: 'fam-a', displayName: 'Fam A 5.5', description: 'Everyday work', resolvedModel: 'fam-a-5-5' },
    ];
    const one = renderWithIdx(<Composer />, { client: host(short), state: state('default') });
    await openModelTray(one.user);
    expect(screen.queryByRole('radiogroup', { name: MODEL_MENU.copy.sortLabel })).toBeNull();
    one.unmount();
    const many = renderWithIdx(<Composer />, { client: host(), state: state('default') });
    await openModelTray(many.user);
    expect(screen.queryByRole('radiogroup', { name: MODEL_MENU.copy.sortLabel })).toBeNull();
    await many.user.click(screen.getByRole('button', { name: MODEL_SWITCHER.copy.filterLabel }));
    const menu = screen.getByRole('listbox', { name: MODEL_SWITCHER.copy.filterLabel });
    expect(within(within(menu).getByRole('group', { name: MODEL_SWITCHER.copy.sortHeading })).getAllByRole('option').map((b) => b.textContent)).toEqual([MODEL_MENU.copy.sortRecent, MODEL_MENU.copy.sortMost, MODEL_MENU.copy.sortAz]);
    await many.user.click(within(menu).getByRole('option', { name: MODEL_MENU.copy.sortAz }));
    expect(usePrefs.getState().modelListSort).toBe('az');
  });
});
