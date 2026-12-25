import { afterEach, describe, expect, it, vi } from 'vitest';
import { DOCK_MENU } from '@idx/protocol/config-desktop';
import type { ProjectSummary } from '../host/host-api';
import type { DockEntry } from './attention';
import { DockMenuController, buildDockMenu, clip, dockPlaces, waitingLabel, type DockRow } from './dock-menu';

const proj = (id: string, o: Partial<ProjectSummary> = {}): ProjectSummary => ({ id, name: id, archived: false, kind: 'repo', pinned: false, lastOpenedAt: 1, ...o });
const wait = (n: number): DockEntry[] => Array.from({ length: n }, (_, i) => ({ sessionId: `s${i}`, projectId: 'p1', label: `idx — chat ${i}` }));
const labels = (rows: DockRow[]): string[] => rows.map((r) => (r.kind === 'separator' ? '—' : r.label));
const ACTIONS = ['New Chat With No Project', 'New Scratch Folder', 'Search…', 'New Window'];

describe('Dock menu (IDX-159)', () => {
  it('nothing waiting, no projects: just the actions', () => {
    expect(labels(buildDockMenu({ waiting: [], projects: [], yantra: false }))).toEqual(ACTIONS);
  });

  it('orders the groups Waiting, Pinned, Recent, actions, with separators between them', () => {
    const rows = buildDockMenu({
      waiting: wait(2),
      projects: [proj('alpha', { pinned: true, pinRank: 1 }), proj('beta', { lastOpenedAt: 5 })],
      yantra: true,
    });
    expect(labels(rows)).toEqual([
      'Needs you (2)', 'idx — chat 0', 'idx — chat 1', '—',
      'Pinned', 'alpha', '—',
      'Recent', 'beta', '—',
      ...ACTIONS, 'Add Projects from Yantra…',
    ]);
    expect(rows[0]).toEqual({ kind: 'heading', label: 'Needs you (2)' });
    expect(rows[1]).toMatchObject({ kind: 'item', action: { type: 'session', projectId: 'p1', sessionId: 's0' } });
  });

  it('caps waiting rows, counts all of them, and adds All that need you…', () => {
    const rows = buildDockMenu({ waiting: wait(8), projects: [], yantra: false });
    const items = rows.slice(0, rows.findIndex((r) => r.kind === 'separator'));
    expect(items[0]).toEqual({ kind: 'heading', label: 'Needs you (8)' });
    expect(items).toHaveLength(1 + DOCK_MENU.waitingMax + 1);
    expect(items.at(-1)).toMatchObject({ label: 'All that need you…', action: { type: 'command', command: 'go-inbox' } });
    expect(labels(buildDockMenu({ waiting: wait(DOCK_MENU.waitingMax), projects: [], yantra: false }))).not.toContain('All that need you…');
  });

  it('pinned follow their manual order; recent are newest first, never repeat a pinned one, capped', () => {
    const projects = [
      proj('p-b', { pinned: true, pinRank: 2, lastOpenedAt: 99 }), proj('p-a', { pinned: true, pinRank: 1 }),
      ...Array.from({ length: 8 }, (_, i) => proj(`r${i}`, { lastOpenedAt: 10 + i })),
      proj('r7', { lastOpenedAt: 17 }), // a duplicate row from the host
    ];
    const { pinned, recent } = dockPlaces(projects);
    expect(pinned.map((p) => p.id)).toEqual(['p-a', 'p-b']);
    expect(recent.map((p) => p.id)).toEqual(['r7', 'r6', 'r5', 'r4', 'r3']);
    expect(recent).toHaveLength(DOCK_MENU.recentMax);
  });

  it('caps pinned', () => {
    const projects = Array.from({ length: 9 }, (_, i) => proj(`p${i}`, { pinned: true, pinRank: i + 1 }));
    expect(dockPlaces(projects).pinned).toHaveLength(DOCK_MENU.pinnedMax);
  });

  it('leaves out archived projects, quick chats, unnamed sandboxes and never-opened projects', () => {
    const { pinned, recent } = dockPlaces([
      proj('gone', { archived: true }),
      proj('chat-ab12cd', { kind: 'sandbox' }),
      proj('quick', { kind: 'sandbox', quick: true }),
      proj('chat-zz99yy', { kind: 'sandbox', quick: false }),
      proj('never', { lastOpenedAt: 0 }),
      proj('notes', { kind: 'sandbox', quick: false, lastOpenedAt: 3 }),
    ]);
    expect([...pinned, ...recent].map((p) => p.id)).toEqual(['notes']);
  });

  it('a scratch folder reads "Scratch · name"; a project row opens by the one open rule', () => {
    const rows = buildDockMenu({ waiting: [], projects: [proj('notes', { kind: 'sandbox', quick: false })], yantra: false });
    expect(rows[1]).toEqual({ kind: 'item', label: 'Scratch · notes', action: { type: 'project', projectId: 'notes' } });
  });

  it('cuts long titles; a waiting row keeps its project and gives way in the chat title', () => {
    expect(clip('a'.repeat(80))).toHaveLength(DOCK_MENU.labelMax);
    expect(clip('a'.repeat(80)).endsWith('…')).toBe(true);
    expect(clip('  two\n lines ')).toBe('two lines');
    const long = waitingLabel(`idx — ${'Refactor the whole updater pipeline and its tests'}`);
    expect(long.length).toBeLessThanOrEqual(DOCK_MENU.labelMax);
    expect(long.startsWith('idx — Refactor')).toBe(true);
    expect(long.endsWith('…')).toBe(true);
    const both = waitingLabel(`${'p'.repeat(50)} — ${'c'.repeat(50)}`);
    expect(both.length).toBeLessThanOrEqual(DOCK_MENU.labelMax);
    expect(both).toContain(' — ');
    const project = buildDockMenu({ waiting: [], projects: [proj('x'.repeat(90), { lastOpenedAt: 2 })], yantra: false })[1];
    expect(project?.kind === 'item' && project.label.length).toBe(DOCK_MENU.labelMax);
  });

  it('actions run the existing renderer commands; Yantra only when its data exists', () => {
    const rows = buildDockMenu({ waiting: [], projects: [], yantra: true });
    expect(rows.flatMap((r) => (r.kind === 'item' ? [r.action] : []))).toEqual([
      { type: 'command', command: 'new-chat' },
      { type: 'command', command: 'new-sandbox' },
      { type: 'command', command: 'command-palette' },
      { type: 'newWindow' },
      { type: 'command', command: DOCK_MENU.yantraCommand },
    ]);
  });
});

describe('DockMenuController (live, debounced)', () => {
  afterEach(() => { vi.useRealTimers(); });
  it('a burst of updates applies one menu with the latest of each input', () => {
    vi.useFakeTimers();
    const apply = vi.fn();
    const c = new DockMenuController(apply, 100);
    c.update({ waiting: wait(1) });
    c.update({ projects: [proj('alpha', { lastOpenedAt: 3 })] });
    c.update({ yantra: true });
    expect(apply).not.toHaveBeenCalled();
    vi.advanceTimersByTime(100);
    expect(apply).toHaveBeenCalledTimes(1);
    expect(labels(c.last)).toEqual(['Needs you (1)', 'idx — chat 0', '—', 'Recent', 'alpha', '—', ...ACTIONS, 'Add Projects from Yantra…']);
    c.update({ waiting: [] });
    vi.advanceTimersByTime(100);
    expect(apply).toHaveBeenCalledTimes(2);
    expect(labels(c.last)[0]).toBe('Recent');
  });
  it('flush applies now and cancels the pending rebuild', () => {
    vi.useFakeTimers();
    const apply = vi.fn();
    const c = new DockMenuController(apply, 100);
    c.update({ yantra: true });
    c.flush();
    vi.advanceTimersByTime(500);
    expect(apply).toHaveBeenCalledTimes(1);
  });
});
