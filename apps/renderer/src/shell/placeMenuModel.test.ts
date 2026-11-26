import { describe, expect, it, vi } from 'vitest';
import { BG_AGENTS } from '@idx/protocol/config-bg-agents';
import { PROJECT_MENU, menuBarLabel } from '#config';
import { useLabsStore } from '../store/labs';
import { makeProject } from '../test/fixtures';
import { findMenuEntry, type MenuEntry, topRows } from '../ui';
import { rememberGrokModels } from '../store/grokStart';
import { AppWindow, ExternalLink } from 'lucide-react';
import { leafRows, placeMenu, projectPaletteRows, runProjectRow } from './placeMenu';

const actions = () => ({
  archivedCount: () => 3, newChatInProject: vi.fn(), openProjectWindow: vi.fn(), bringProjectHere: vi.fn(), pinProject: vi.fn(), openTerminalIn: vi.fn(),
  openAllChats: vi.fn(), openNow: vi.fn(), putAwayFinished: vi.fn(), openImport: vi.fn(), openArchive: vi.fn(), keepProject: vi.fn(), closeProject: vi.fn(), archiveProject: vi.fn(), discardProject: vi.fn(),
}) as never;
const folder = makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/r/site' });
const sandbox = makeProject({ id: 'p2', name: 'sb', kind: 'sandbox', quick: false, path: '/sb' });
const openIn = () => [{ kind: 'item', id: 'open-in', label: 'Open in', onSelect: () => undefined, submenu: [{ kind: 'item', id: 'open-in-finder', label: 'Finder', onSelect: () => undefined }] }] as MenuEntry[];
const move: MenuEntry[] = [
  { kind: 'item', id: 'move-top', label: 'Move to top', disabled: true, onSelect: () => undefined },
  { kind: 'item', id: 'move-down', label: 'Move down', onSelect: () => undefined },
];
const everything = { rename: () => undefined, move, openIn, close: () => undefined, places: { elsewhere: true, windows: [{ id: 'w2', label: 'notes', locked: false }] } };
const all = (list: readonly MenuEntry[]): Array<Extract<MenuEntry, { kind: 'item' }>> => list.flatMap((e) => (e.kind !== 'item' ? [] : [e, ...all(e.submenu ?? [])]));
const labels = (list: readonly MenuEntry[]) => list.flatMap((e) => (e.kind === 'item' ? [e.label] : []));

describe('ticket 639: the project menu on the one menu model', () => {
  it('at most 12 rows at the top, in the model order, with every option a surface can pass', () => {
    for (const p of [folder, sandbox]) {
      const m = placeMenu(p, actions(), everything);
      expect(topRows(m)).toBeLessThanOrEqual(12);
      expect(labels(m)).toEqual([
        'Open in new window', 'Bring here', 'Move to window',
        'Pin project', 'Rename project…', 'Open terminal here', p === folder ? 'Find a chat in site' : 'Find a chat in sb', 'Open in', 'Project settings', 'More',
        'Close project', p === folder ? 'Archive project' : 'Discard sandbox',
      ]);
    }
  });
  it('ticket 1504: finding a chat in the project is a menu row that opens All chats for it', () => {
    const a = actions() as unknown as { openAllChats: ReturnType<typeof vi.fn> };
    const row = all(placeMenu(folder, a as never, everything)).find((r) => r.id === 'find-chats')!;
    expect(row.label).toBe('Find a chat in site');
    row.onSelect();
    expect(a.openAllChats).toHaveBeenCalledWith('p1');
  });
  it('no dimmed rows, no second lines (explanations are tooltips), nothing red', () => {
    const rows = all(placeMenu(folder, actions(), everything));
    expect(rows.filter((r) => r.disabled)).toEqual([]);
    expect(rows.filter((r) => r.description !== undefined)).toEqual([]);
    expect(rows.filter((r) => r.destructive)).toEqual([]);
    expect(findMenuEntry(placeMenu(folder, actions(), everything), 'close')?.tooltip).toBe('Leaves the sidebar and tabs; chats keep running');
  });
  it('settings of the project under Project settings ▸; rare rows under More ▸ (a row that cannot move is left out)', () => {
    const m = placeMenu(sandbox, actions(), everything);
    expect(labels(findMenuEntry(m, 'project-settings')!.submenu!)).toEqual(['Project colour…', 'New chats start with…', 'New chats here', 'Setup command…', 'Trust…']);
    expect(labels(findMenuEntry(m, 'more-group')!.submenu!)).toEqual(['Move to a project…', 'Open now…', 'Background agents…', 'Archive finished chats', 'Chats started elsewhere…', 'Archive of this sandbox (3)', 'Move in list']);
    expect(labels(findMenuEntry(m, 'move-group')!.submenu!)).toEqual(['Move down']);
  });
  it('New Grok chats use… appears once Grok has listed its models; Model ▸ and Effort ▸ each have one Follow Settings', () => {
    expect(findMenuEntry(placeMenu(folder, actions(), everything), 'grok-start')).toBeUndefined();
    rememberGrokModels([{ value: 'g-a', displayName: 'Grok A', supportsEffort: true, effortLevels: ['low', 'high'] }] as never);
    const m = placeMenu(folder, actions(), everything);
    const grok = findMenuEntry(m, 'grok-start')!;
    expect(labels(grok.submenu!)).toEqual(['Model', 'Effort']);
    for (const id of ['grok-start-model', 'grok-start-effort']) expect(labels(findMenuEntry(m, id)!.submenu!).filter((l) => l === 'Follow Settings')).toHaveLength(1);
    rememberGrokModels([] as never);
  });
  it('the menu bar Project menu: its words are the menu\'s, and every row runs for the project in front', () => {
    const rows = leafRows(placeMenu(folder, actions(), everything));
    for (const r of PROJECT_MENU.menuBarRows) {
      expect(rows.find((x) => x.id === r.id)?.label.replace(/ \(\d+\)$/, '')).toBe(r.label);
      expect(menuBarLabel(r.label)).toMatch(/^[A-Z]/);
    }
    const a = actions() as unknown as Record<string, ReturnType<typeof vi.fn>>;
    for (const r of PROJECT_MENU.menuBarRows) expect(runProjectRow(folder, r.id, a as never, { elsewhere: false, windows: [] })).toBe(true);
    expect(a.pinProject).toHaveBeenCalledWith('p1', true);
    expect(a.closeProject).toHaveBeenCalledWith('p1');
    expect(runProjectRow(undefined, 'pin', a as never, { elsewhere: false, windows: [] })).toBe(false);
    // Archive is Discard for a sandbox; Pin is Unpin once pinned.
    expect(runProjectRow(sandbox, 'archive', a as never, { elsewhere: false, windows: [] })).toBe(true);
    expect(a.discardProject).toHaveBeenCalledWith('p2');
    expect(runProjectRow({ ...folder, pinned: true }, 'pin', a as never, { elsewhere: false, windows: [] })).toBe(true);
    expect(a.pinProject).toHaveBeenLastCalledWith('p1', false);
  });
  it('⌘K lists the same rows with the same words (no settings choices, no rename)', () => {
    expect(projectPaletteRows(folder, actions(), { elsewhere: false, windows: [] }).map((r) => r.label))
      .toEqual(['Open in new window', 'Pin project', 'Open terminal here', 'Open now…', 'Chats started elsewhere…', 'Archive of this project (3)', 'Close project', 'Archive project']);
  });
  it('ticket 598: Open now… and Archive finished chats sit under More ▸ (the top level stays short) and run the project\'s actions', () => {
    const a = actions() as unknown as { openNow: ReturnType<typeof vi.fn>; putAwayFinished: ReturnType<typeof vi.fn> };
    const m = placeMenu(folder, a as never, everything);
    expect(labels(findMenuEntry(m, 'more-group')!.submenu!)).toEqual(expect.arrayContaining(['Open now…', 'Archive finished chats']));
    expect(labels(m)).not.toContain('Open now…');
    runProjectRow(folder, 'open-now', a as never, { elsewhere: false, windows: [] });
    expect(a.openNow).toHaveBeenCalledWith('p1');
    leafRows(m).find((r) => r.id === 'put-away-finished')!.onSelect();
    expect(a.putAwayFinished).toHaveBeenCalledWith('p1');
  });
});

describe('IDX-236: Background agents… in the project menu', () => {
  const setLab = (state: 'on' | 'off' | 'limited', projects: string[] = []) => useLabsStore.setState({ snapshot: { features: [{ id: BG_AGENTS.labId, name: 'n', what: 'w', writes: 'x', since: '0.1.60', ships: 'off', limited: { kind: 'projects' }, state, projects, cap: null }] } as never, load: 'ready' });
  const has = (p: typeof folder) => all(placeMenu(p, actions(), everything)).some((e) => e.label === BG_AGENTS.copy.menu);
  it('stays in the menu; a stored Off or Limited does not remove it', () => {
    useLabsStore.setState({ snapshot: null, load: 'loading' });
    expect(has(folder)).toBe(true);
    setLab('limited', ['other']); expect(has(folder)).toBe(true); expect(has(sandbox)).toBe(true);
    setLab('off'); expect(has(folder)).toBe(true);
    useLabsStore.setState({ snapshot: null, load: 'loading' });
  });
});

describe('IDX-1183 (R2A2, R2-25): the project menu does not draw two different commands with one icon', () => {
  it('Open in new window (app window), Move to window and Open in (square arrow out) each have their own icon', () => {
    const top = placeMenu(folder, actions(), { ...everything, openIn: () => [{ kind: 'item', id: 'open-in', label: 'Open in', icon: ExternalLink, onSelect: () => undefined }] as MenuEntry[] }).filter((e): e is Extract<MenuEntry, { kind: 'item' }> => e.kind === 'item');
    const icon = (id: string) => top.find((e) => e.id === id)?.icon;
    expect(icon('new-window')).toBe(AppWindow);
    expect(icon('open-in')).toBe(ExternalLink);
    const icons = ['new-window', 'move-to-window', 'open-in'].map(icon);
    expect(new Set(icons).size).toBe(icons.length);
  });
});
