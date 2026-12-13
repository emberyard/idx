import { afterEach, describe, expect, it, vi } from 'vitest';
import { WINDOW_CASCADE_PX, WINDOW_PAGE_RECOVERY } from '@idx/protocol/config-desktop';
import { IPC } from '../../shared/ipc';
import type { ProjectSummary } from '../host/host-api';
import type { Rect } from './bounds';
import { WindowPersister } from './persister';
import type { SavedWindow } from './types';
import { WindowManager, type WindowFactory, type WindowHandle, type WindowHandleEvent } from './window-manager';

const AREA = { x: 0, y: 25, width: 1728, height: 1092 };
const BOUNDS = { x: 100, y: 100, width: 1200, height: 800 };
let nextNative = 1;

class FakeHandle implements WindowHandle {
  readonly nativeId = nextNative++;
  destroyed = false;
  focusedFlag = false;
  sent: Array<[string, unknown]> = [];
  private readonly handlers = new Map<WindowHandleEvent, Array<() => void>>();
  private readonly goneCbs: Array<(reason: string, exitCode: number) => void> = [];
  private readonly loadedCbs: Array<() => void> = [];
  reloads = 0;
  constructor(public readonly windowId: string, public bounds: Rect, public readonly armedAtCreate: boolean) {}
  getBounds(): Rect { return { ...this.bounds }; }
  setBounds(b: Rect): void { this.bounds = { ...b }; }
  isDestroyed(): boolean { return this.destroyed; }
  isFocused(): boolean { return this.focusedFlag; }
  focus(): void { this.focusedFlag = true; }
  close(): void { this.fire('close'); this.destroyed = true; this.fire('closed'); }
  send(channel: string, payload: unknown): void { this.sent.push([channel, payload]); }
  on(event: WindowHandleEvent, cb: () => void): void { this.handlers.set(event, [...(this.handlers.get(event) ?? []), cb]); }
  fire(event: WindowHandleEvent): void { for (const cb of this.handlers.get(event) ?? []) cb(); }
  onPageGone(cb: (reason: string, exitCode: number) => void): void { this.goneCbs.push(cb); }
  onPageLoaded(cb: () => void): void { this.loadedCbs.push(cb); }
  reload(): void { this.reloads++; }
  /** IDX-1710: the page process dies (killed, crashed, out of memory). */
  pageGone(reason = 'killed', exitCode = 15): void { for (const cb of this.goneCbs) cb(reason, exitCode); }
  pageLoaded(): void { for (const cb of this.loadedCbs) cb(); }
}

const win = (id: string, projectIds: string[], active: string | null = projectIds[0] ?? null): SavedWindow =>
  ({ id, bounds: BOUNDS, projectIds, activeProjectId: active, layout: null });
const proj = (id: string, archived = false): ProjectSummary => ({ id, name: id.toUpperCase(), archived });

function setup(saved: SavedWindow[], projects: ProjectSummary[], debounceMs = 0) {
  const calls: string[] = [];
  const host = {
    windowList: vi.fn(async () => { calls.push('list'); return saved; }),
    projectList: vi.fn(async () => { calls.push('projects'); return projects; }),
    windowRegister: vi.fn(async (w: SavedWindow) => { calls.push(`register:${w.id}`); }),
    windowUnregister: vi.fn(async (id: string) => { calls.push(`unregister:${id}`); }),
  };
  const persister = new WindowPersister(async (w) => { calls.push(`save:${w.id}:${w.projectIds.join(',')}`); }, debounceMs, () => {});
  const created: FakeHandle[] = [];
  const factory: WindowFactory = {
    create: (id, b) => { const h = new FakeHandle(id, b, persister.isArmed); created.push(h); return h; },
    workAreas: () => [AREA],
  };
  let n = 0;
  const wm = new WindowManager({ factory, host, persister, newId: () => `new-${++n}`, log: () => {} });
  const handle = (id: string): FakeHandle => created.find((h) => h.windowId === id)!;
  return { wm, calls, created, persister, handle };
}

const restored = async () => {
  const s = setup([win('w1', ['p1', 'p2'], 'p2'), win('w2', ['gone']), win('w3', ['p3'])], [proj('p1'), proj('p2'), proj('p3')]);
  await s.wm.restore();
  s.calls.length = 0;
  return s;
};

describe('WindowManager.restore', () => {
  it('reads host state first, creates windows while disarmed, then arms and registers', async () => {
    const { wm, calls, created, persister } = setup([win('w1', ['p1', 'p2'], 'p2'), win('w2', ['gone']), win('w3', ['p3'])], [proj('p1'), proj('p2'), proj('p3')]);
    expect(await wm.restore()).toEqual({ opened: 2, skipped: 1 });
    expect(calls.slice(0, 2).sort()).toEqual(['list', 'projects']);
    expect(calls.slice(2)).toEqual(['register:w1', 'register:w3']);
    expect(created.map((h) => [h.windowId, h.armedAtCreate])).toEqual([['w1', false], ['w3', false]]);
    expect(persister.isArmed).toBe(true);
    expect(wm.getState('w1')).toEqual({ id: 'w1', projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { windowRole: 'main' } });
  });

  it('an early-window bounds event does not wipe the roster before restore reads it', async () => {
    const saved = [win('w1', ['p1'], 'p1')];
    let roster: unknown[] = [{ id: 'w1', role: 'main', bounds: BOUNDS, displayId: 0, originX: 0, originY: 25, projectIds: ['p1'], activeProjectId: 'p1', closed: false }];
    const { wm, handle } = setup(saved, [proj('p1')]);
    (wm as unknown as { d: { roster: { read(): unknown[]; write(e: readonly unknown[]): void } } }).d.roster = {
      read: () => roster as never,
      write: (e) => { roster = [...e]; },
    };
    const id = wm.openEarly({ id: 'w1', bounds: BOUNDS });
    handle(id).fire('bounds-changed');
    expect(roster[0]).toMatchObject({ projectIds: ['p1'], closed: false });
    await wm.restore();
    expect(wm.getState('w1')?.projectIds).toEqual(['p1']);
  });

  it('opens one fresh centred window when nothing restores', async () => {
    const { wm, calls, created } = setup([], []);
    expect(await wm.restore()).toEqual({ opened: 1, skipped: 0 });
    // IDX-18: 80% of the 1728×1092 work area, centred.
    expect(created[0]!.bounds).toEqual({ x: 173, y: 134, width: 1382, height: 874 });
    expect(calls).toContain('register:new-1');
  });

  it('treats archived projects as missing', async () => {
    const { wm } = setup([win('w1', ['p1'])], [proj('p1', true)]);
    expect(await wm.restore()).toEqual({ opened: 1, skipped: 1 }); // skipped w1, opened a fresh window
  });

  it('refuses to run after the persister is armed', async () => {
    const { wm, persister } = setup([], []);
    persister.arm();
    await expect(wm.restore()).rejects.toThrow(/before the persister is armed/);
  });
});

describe('WindowManager moves', () => {
  it('moves a project into another window and persists both', async () => {
    const { wm, calls, persister, handle } = await restored();
    expect(wm.moveProject('p2', 'w3')).toEqual({ ok: true, windowId: 'w3' });
    expect(wm.getState('w3')).toMatchObject({ projectIds: ['p3', 'p2'], activeProjectId: 'p2' });
    expect(wm.getState('w1')).toMatchObject({ projectIds: ['p1'], activeProjectId: 'p1' });
    expect(handle('w1').sent.at(-1)).toEqual([IPC.windowState, { ...wm.getState('w1'), seq: 1, rev: 0 }]);
    await persister.flush();
    expect(calls.sort()).toEqual(['save:w1:p1', 'save:w3:p3,p2']);
  });

  it('IDX-165: a window emptied by a move stays open on the empty state (nothing closes behind the user)', async () => {
    const { wm, handle } = await restored();
    const events: string[] = [];
    wm.onEvent((e) => events.push(e.type));
    expect(wm.moveProject('p3', 'w1', { index: 0 })).toEqual({ ok: true, windowId: 'w1' });
    expect(handle('w3').isDestroyed()).toBe(false);
    expect(wm.getState('w3')).toMatchObject({ projectIds: [], activeProjectId: null, layout: { emptyHome: true } });
    expect(wm.count()).toBe(2);
    expect(wm.getState('w1')!.projectIds).toEqual(['p3', 'p1', 'p2']);
    expect(events).toEqual(['project-moved']);
  });

  it('puts a project on the other screen and keeps its siblings where they are', async () => {
    const { wm, created } = await restored();
    const screens = [
      { id: 1, area: { x: 0, y: 0, width: 1920, height: 1080 } },
      { id: 2, area: { x: 1920, y: 0, width: 1920, height: 1080 } },
    ];
    wm.setTestDisplays(screens);
    const split = wm.moveToOtherDisplay('p1', 'w1');
    expect(split.ok).toBe(true);
    if (!split.ok) return;
    expect(split.windowId).not.toBe('w1');
    expect(wm.getState('w1')!.projectIds).toEqual(['p2']);
    expect(wm.getState(split.windowId)!.projectIds).toEqual(['p1']);
    expect(created.find((h) => h.windowId === split.windowId)!.bounds.x).toBeGreaterThanOrEqual(1920);
    const whole = wm.moveToOtherDisplay('p3', 'w3');
    expect(whole).toMatchObject({ ok: true, windowId: 'w3' });
    expect(created.find((h) => h.windowId === 'w3')!.bounds.x).toBeGreaterThanOrEqual(1920);
    expect(wm.getState('w3')!.projectIds).toEqual(['p3']);
    wm.setTestDisplays([{ id: 1, area: { x: 0, y: 0, width: 800, height: 600 } }]);
    expect(wm.moveToOtherDisplay('p2', 'w1')).toEqual({ ok: false, reason: 'only one screen' });
  });

  it('tears a project off into a new window at the drop point', async () => {
    const { wm, calls, created } = await restored();
    expect(wm.moveProject('p1', 'new', { at: { x: 500, y: 300 } })).toEqual({ ok: true, windowId: 'new-1' });
    expect(created.at(-1)!.bounds).toEqual({ x: 380, y: 280, width: 1200, height: 800 });
    expect(wm.getState('new-1')).toMatchObject({ projectIds: ['p1'], activeProjectId: 'p1' });
    expect(calls).toContain('register:new-1');
  });

  it('IDX-66: opens a project no window holds alone in a new window (sidebar "Open in own window")', async () => {
    const { wm } = await restored();
    const r = wm.moveProject('p-closed', 'new');
    expect(r.ok).toBe(true);
    const id = (r as { windowId: string }).windowId;
    expect(wm.getState(id)).toMatchObject({ projectIds: ['p-closed'], activeProjectId: 'p-closed' });
    expect(wm.moveProject('p-closed-2', 'w1')).toMatchObject({ ok: false });
  });

  it('refuses to tear off the only project of a window', async () => {
    const { wm } = await restored();
    expect(wm.moveProject('p3', 'new')).toEqual({ ok: false, reason: 'project is the only one in its window' });
  });

  it('update() with a project owned elsewhere moves it (one window per project)', async () => {
    const { wm, handle } = await restored();
    wm.update('w1', { projectIds: ['p1', 'p2', 'p3'], activeProjectId: 'p3' });
    expect(wm.getState('w1')).toMatchObject({ projectIds: ['p1', 'p2', 'p3'], activeProjectId: 'p3' });
    expect(wm.getState('w3')?.projectIds).toEqual([]);
    void handle;
  });
});

describe('WindowManager close/quit', () => {
  it('a user close persists empty projectIds; a close during quit keeps the record', async () => {
    const a = await restored();
    a.handle('w1').close();
    await a.persister.flush();
    expect(a.calls).toEqual(['save:w1:']);

    const b = await restored();
    b.wm.setQuitting();
    b.handle('w1').close();
    await b.persister.flush();
    expect(b.calls).toEqual([]);
  });

  it('persists bounds changes after arm', async () => {
    const { calls, persister, handle } = await restored();
    handle('w3').bounds = { ...BOUNDS, x: 300 };
    handle('w3').fire('bounds-changed');
    await persister.flush();
    expect(calls).toEqual(['save:w3:p3']);
  });
});

describe('WindowManager close → restore round trip', () => {
  it('a user-closed window is not reopened; windows open at quit are all restored', async () => {
    const saved = new Map<string, SavedWindow>();
    const first = setup([win('w1', ['p1']), win('w2', ['p2'])], [proj('p1'), proj('p2')]);
    await first.wm.restore();
    // User closes w1, then the app quits with w2 still open.
    first.handle('w1').close();
    first.wm.setQuitting();
    first.handle('w2').close();
    await first.persister.flush();
    expect(first.calls).toContain('save:w1:');
    expect(first.calls.some((c) => c.startsWith('save:w2'))).toBe(false);
    // Host now holds w1 with [] and w2 unchanged → next launch restores only w2.
    saved.set('w1', win('w1', [], null));
    saved.set('w2', win('w2', ['p2']));
    const second = setup([...saved.values()], [proj('p1'), proj('p2')]);
    expect(await second.wm.restore()).toEqual({ opened: 1, skipped: 1 });
    expect(second.created.map((h) => h.windowId)).toEqual(['w2']);
    // …and the closed record is pruned after restore, so empties never accumulate.
    expect(second.calls).toContain('unregister:w1');
    expect(second.calls.filter((c) => c.startsWith('unregister:'))).toEqual(['unregister:w1']);
  });
});

describe('IDX-89 archiving a project closes its own project window', () => {
  it('the closed project window is saved closed (restore skips it), ⌘⇧T does not bring it back, and main stays main', async () => {
    const projects = [proj('p1'), proj('p2'), proj('p3')];
    const s = setup([win('w1', ['p1'])], projects);
    await s.wm.restore();
    const pw = s.wm.openPlace('p3', 'w1', { mode: 'newWindow' }).windowId;
    expect(s.wm.getState(pw)?.projectIds).toEqual(['p3']);
    s.calls.length = 0;
    // The renderer archives p3 on the host, then closes its window (window.close() → a user close).
    projects[2] = proj('p3', true);
    s.handle(pw).close();
    await s.persister.flush();
    expect(s.calls).toContain(`save:${pw}:`);
    expect(s.wm.count()).toBe(1);
    expect(await s.wm.reopenClosed()).toBeUndefined();
    expect(s.wm.count()).toBe(1);
  });
});

describe('WindowManager.openEarly (IDX-30: the window opens while the host boots)', () => {
  it('opens before any host call, with the hinted id and bounds, and never persists while disarmed', async () => {
    const s = setup([win('w1', ['p1'])], [proj('p1')]);
    expect(s.wm.openEarly({ id: 'w1', bounds: { x: 50, y: 60, width: 1000, height: 700 } })).toBe('w1');
    expect(s.calls).toEqual([]);
    expect(s.created.map((h) => [h.windowId, h.armedAtCreate])).toEqual([['w1', false]]);
    expect(s.wm.hint()).toEqual({ id: 'w1', bounds: { x: 50, y: 60, width: 1000, height: 700 } });
  });

  it('restore adopts the early window for its own saved record: no second window, saved bounds applied', async () => {
    const s = setup([win('w1', ['p1', 'p2'], 'p2'), win('w3', ['p3'])], [proj('p1'), proj('p2'), proj('p3')]);
    s.wm.openEarly({ id: 'w1', bounds: { x: 50, y: 60, width: 1000, height: 700 } });
    expect(await s.wm.restore()).toEqual({ opened: 2, skipped: 0 });
    expect(s.created.map((h) => h.windowId)).toEqual(['w1', 'w3']);
    expect(s.handle('w1').bounds).toEqual(BOUNDS);
    expect(s.wm.getState('w1')).toEqual({ id: 'w1', projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { windowRole: 'main' } });
    expect(s.calls).toEqual(expect.arrayContaining(['register:w1', 'register:w3']));
    expect(s.calls.some((c) => c.startsWith('unregister:'))).toBe(false);
  });

  it('a stale hint (its window was closed): the early window takes over the first saved window and the old id is unregistered', async () => {
    const s = setup([win('w2', ['p2'])], [proj('p2')]);
    s.wm.openEarly({ id: 'gone', bounds: BOUNDS });
    expect(await s.wm.restore()).toEqual({ opened: 1, skipped: 0 });
    expect(s.created.map((h) => h.windowId)).toEqual(['gone']);
    expect(s.wm.getState('gone')).toMatchObject({ projectIds: ['p2'], activeProjectId: 'p2' });
    expect(s.calls).toEqual(expect.arrayContaining(['register:gone', 'unregister:w2']));
  });

  it('first launch (no hint, nothing saved): the early window is the fresh window', async () => {
    const s = setup([], []);
    const id = s.wm.openEarly(null);
    expect(await s.wm.restore()).toEqual({ opened: 1, skipped: 0 });
    expect(s.created.map((h) => h.windowId)).toEqual([id]);
    expect(s.calls).toContain(`register:${id}`);
  });

  it('an early window the user closed before the host was ready is not adopted', async () => {
    const s = setup([win('w1', ['p1'])], [proj('p1')]);
    s.wm.openEarly({ id: 'w1', bounds: BOUNDS });
    s.handle('w1').close();
    expect(await s.wm.restore()).toEqual({ opened: 1, skipped: 0 });
    expect(s.created.filter((h) => !h.destroyed).map((h) => h.windowId)).toEqual(['w1']);
  });

  it('clamps a hint that is off every display', () => {
    const s = setup([], []);
    s.wm.openEarly({ id: 'w9', bounds: { x: 9000, y: 9000, width: 800, height: 600 } });
    const b = s.created[0]!.bounds;
    expect(b.x).toBeLessThan(AREA.x + AREA.width);
    expect(b.y).toBeLessThan(AREA.y + AREA.height);
  });
});

describe('WindowManager.openNew placement (IDX-41)', () => {
  it('the first window opens at the default spot; the next steps down-right from the focused one', async () => {
    const { wm, handle } = setup([], []);
    const a = wm.openNew([]);
    const first = handle(a).getBounds();
    handle(a).setBounds({ ...first, x: 100, y: 200 });
    handle(a).focus();
    const b = wm.openNew([]);
    expect(handle(b).getBounds()).toMatchObject({ x: 100 + WINDOW_CASCADE_PX, y: 200 + WINDOW_CASCADE_PX, width: first.width, height: first.height });
  });
  it('with nothing focused it cascades from the last window, and never lands exactly on top of it', () => {
    const { wm, handle } = setup([], []);
    const a = wm.openNew([]);
    const b = wm.openNew([]);
    expect(handle(b).getBounds()).not.toEqual(handle(a).getBounds());
  });
});

describe('WindowManager closing a project window (ticket 299)', () => {
  it('tells main which projects the user closed, so their idle chats stop; a quit does not', async () => {
    const s = await restored();
    const seen: { type: string; projectIds?: string[] }[] = [];
    s.wm.onEvent((e) => seen.push(e as never));
    s.handle('w3').close();
    expect(seen.find((e) => e.type === 'project-window-closing')).toMatchObject({ projectIds: ['p3'] });
  });
});

describe('WindowManager.reopenClosed (Polish A)', () => {
  it('brings back the last closed window with its tabs, chat in front and layout, at its bounds', async () => {
    const s = await restored();
    s.handle('w3').close();
    expect(s.wm.canReopenClosed()).toBe(true);
    const id = await s.wm.reopenClosed();
    expect(id).toBeDefined();
    expect(s.wm.getState(id!)).toMatchObject({ projectIds: ['p3'], activeProjectId: 'p3' });
    expect(s.handle(id!).bounds).toEqual(BOUNDS);
    expect(s.calls).toContain(`register:${id!}`);
    expect(s.wm.canReopenClosed()).toBe(false);
    expect(await s.wm.reopenClosed()).toBeUndefined();
  });

  it('leaves out projects now open in another window, and skips a window left with none', async () => {
    const s = await restored();
    s.handle('w1').close(); // p1, p2
    s.handle('w3').close(); // p3
    s.wm.openNew(['p3']);
    // w3's only project is open elsewhere: skipped; w1 comes back instead.
    const id = await s.wm.reopenClosed();
    expect(s.wm.getState(id!)).toMatchObject({ projectIds: ['p1', 'p2'], activeProjectId: 'p2' });
  });

  it('a window closed at quit is not offered (it restores next launch instead)', async () => {
    const s = await restored();
    s.wm.setQuitting();
    s.handle('w1').close();
    expect(s.wm.canReopenClosed()).toBe(false);
  });
});

describe('Polish A verifier follow-ups', () => {
  it('a window emptied by a move is not offered by Reopen Closed Window', async () => {
    const s = await restored();
    s.wm.moveProject('p3', 'w1');
    expect(s.wm.canReopenClosed()).toBe(false);
  });
});

describe('IDX-165 placement: windows are containers, the lock is opt-in, one project = one window', () => {
  const two = async () => {
    const s = setup([win('w1', ['p1', 'p2'], 'p1')], [proj('p1'), proj('p2'), proj('p3'), proj('p4')]);
    await s.wm.restore();
    return s;
  };
  const holders = (wm: WindowManager, p: string): string[] => wm.list().filter((w) => w.projectIds.includes(p)).map((w) => w.id);

  it('a window torn off or opened for a project is an ordinary UNLOCKED window', async () => {
    const { wm } = await two();
    const id = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    expect(wm.isLocked(id)).toBe(false);
    expect(wm.getState(id)?.layout).toEqual({ windowRole: 'detached' });
    expect(wm.moveProject('p1', id)).toMatchObject({ ok: true }); // a second project can join it
    expect(wm.getState(id)?.projectIds).toEqual(['p2', 'p1']);
  });
  it('windows saved before IDX-165 (with the old dedicated role) migrate UNLOCKED and the old key is dropped', async () => {
    const saved: SavedWindow = { ...win('w1', ['p1']), layout: { dedicatedProjectId: 'p1', nav: { expanded: [] } } };
    const s = setup([saved], [proj('p1'), proj('p2')]);
    await s.wm.restore();
    expect(s.wm.isLocked('w1')).toBe(false);
    expect(s.wm.getState('w1')?.layout).toEqual({ nav: { expanded: [] }, windowRole: 'main' });
    expect(s.wm.moveProject('p2', 'w1')).toMatchObject({ ok: false }); // p2 is not open anywhere: nothing to move
  });
  it('the lock is main\'s: needs exactly one project, survives a renderer layout save, and the renderer cannot set it', async () => {
    const { wm } = await two();
    expect(wm.setLocked('w1', true)).toMatchObject({ ok: false }); // two projects
    const id = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    expect(wm.setLocked(id, true)).toEqual({ ok: true });
    expect(wm.getState(id)?.layout).toEqual({ windowLocked: true, dedicatedProjectId: 'p2', windowRole: 'detached' });
    wm.update(id, { layout: { nav: { expanded: [] } } });
    expect(wm.isLocked(id)).toBe(true);
    wm.update('w1', { layout: { windowLocked: true, dedicatedProjectId: 'p1' } });
    expect(wm.isLocked('w1')).toBe(false);
    expect(wm.setLocked(id, false)).toEqual({ ok: true });
    expect(wm.isLocked(id)).toBe(false);
  });
  it('a lock does not outlive its one project (closing the tab, or moving it out, unlocks)', async () => {
    const { wm } = await two();
    const id = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    wm.setLocked(id, true);
    wm.update(id, { projectIds: [] });
    expect(wm.isLocked(id)).toBe(false);
    wm.update(id, { projectIds: ['p2'] });
    expect(wm.isLocked(id)).toBe(false);
  });
  it('a move into a locked window asks to unlock (nothing moves); unlock:true unlocks and moves', async () => {
    const { wm, handle } = await two();
    const id = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    wm.setLocked(id, true);
    expect(wm.moveProject('p1', id)).toMatchObject({ ok: false, needsUnlock: true, windowId: id });
    expect(handle(id).sent).toContainEqual([IPC.unlockPrompt, { projectId: 'p1' }]);
    expect(holders(wm, 'p1')).toEqual(['w1']);
    expect(wm.moveProject('p1', id, { unlock: true })).toMatchObject({ ok: true });
    expect(wm.isLocked(id)).toBe(false);
    expect(holders(wm, 'p1')).toEqual([id]);
  });
  it('moving a project out of a group leaves the other tabs untouched; an emptied window stays open on the empty state', async () => {
    const { wm, created } = await two();
    const n = created.length;
    const id = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    expect(wm.getState('w1')).toMatchObject({ projectIds: ['p1'], activeProjectId: 'p1' });
    wm.moveProject('p2', 'w1');
    expect(wm.getState('w1')?.projectIds).toEqual(['p1', 'p2']);
    wm.moveProject('p1', id);
    wm.moveProject('p2', id);
    expect(wm.getState('w1')).toMatchObject({ projectIds: [], activeProjectId: null, layout: { emptyHome: true } });
    expect(created.length).toBe(n + 1);
    expect(wm.count()).toBe(2);
  });
  it('GUARD: a project can never be in two windows, whatever path tries it (restore, racing patches, a stale record)', async () => {
    const s = setup([win('w1', ['p1', 'p2']), win('w2', ['p2', 'p3'])], [proj('p1'), proj('p2'), proj('p3')]);
    await s.wm.restore();
    expect(holders(s.wm, 'p2')).toEqual(['w1']);
    // a renderer patch claiming a project another window holds moves it (one holder), never copies it
    s.wm.update('w2', { projectIds: ['p3', 'p1'] });
    expect(holders(s.wm, 'p1')).toEqual(['w2']);
    // the model itself refuses a second holder even when asked directly
    const model = (s.wm as unknown as { model: { upsert(w: SavedWindow): string[]; windowOf(p: string): string | undefined } }).model;
    expect(model.upsert({ ...win('w9', ['p3', 'p9']) })).toEqual(['p3']);
    expect(holders(s.wm, 'p3')).toEqual(['w2']);
  });
  it('open elsewhere is focused by default; Bring Here MOVES it (never copies); open nowhere is a tab here', async () => {
    const { wm, handle } = await two();
    const pw = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    handle(pw).focusedFlag = false;
    expect(wm.openPlace('p2', 'w1', { sessionId: 's9' })).toEqual({ windowId: pw, here: false });
    expect(handle(pw).focusedFlag).toBe(true);
    expect(handle(pw).sent).toContainEqual([IPC.focusSession, { projectId: 'p2', sessionId: 's9' }]);
    expect(wm.openPlace('p1', 'w1')).toEqual({ windowId: 'w1', here: true });
    expect(wm.openPlace('p3', 'w1')).toEqual({ windowId: 'w1', here: true });
    const r = wm.openPlace('p2', 'w1', { mode: 'bringHere' });
    expect(r).toEqual({ windowId: 'w1', here: false });
    expect(holders(wm, 'p2')).toEqual(['w1']);
    expect(wm.getState('w1')).toMatchObject({ activeProjectId: 'p2' });
  });
  it('a locked asking window sends a default open to a NEW (unlocked) window; Bring Here into it asks to unlock', async () => {
    const { wm, handle } = await two();
    const lw = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    wm.setLocked(lw, true);
    const r = wm.openPlace('p3', lw, { sessionId: 's3' });
    expect(r.here).toBe(false);
    expect(r.windowId).not.toBe(lw);
    expect(wm.isLocked(r.windowId)).toBe(false);
    expect(wm.getState(r.windowId)).toMatchObject({ projectIds: ['p3'], layout: { activeSessionByProject: { p3: 's3' } } });
    expect(holders(wm, 'p1')).toEqual(['w1']);
    expect(wm.openPlace('p1', lw, { mode: 'bringHere' })).toEqual({ windowId: lw, here: false });
    expect(handle(lw).sent).toContainEqual([IPC.unlockPrompt, { projectId: 'p1' }]);
    expect(holders(wm, 'p1')).toEqual(['w1']);
  });
  it('⌘↵ new window: open nowhere → new window; in a group → moved out; alone in its window → just focused', async () => {
    const { wm } = await two();
    const a = wm.openPlace('p3', 'w1', { mode: 'newWindow' });
    expect(a.here).toBe(false);
    expect(wm.getState(a.windowId)?.projectIds).toEqual(['p3']);
    const b = wm.openPlace('p2', 'w1', { mode: 'newWindow' });
    expect(wm.getState(b.windowId)?.projectIds).toEqual(['p2']);
    expect(wm.openPlace('p2', 'w1', { mode: 'newWindow' }).windowId).toBe(b.windowId);
    expect(holders(wm, 'p2')).toEqual([b.windowId]);
  });
  it('notifications: defaultOpener is the focused project window, else the first project window', async () => {
    const { wm, handle } = await two();
    const pw = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    handle(pw).focusedFlag = false;
    handle('w1').focusedFlag = false;
    expect(wm.defaultOpener()).toBe('w1');
    handle(pw).focusedFlag = true;
    expect(wm.defaultOpener()).toBe(pw);
  });
});

describe('IDX-431: structural layout changes are written at once, sizes debounce', () => {
  afterEach(() => { vi.useRealTimers(); });
  const armed = async () => {
    vi.useFakeTimers();
    const s = setup([win('w1', ['p1', 'p2'], 'p1'), win('w2', ['p3'])], [proj('p1'), proj('p2'), proj('p3')], 400);
    await s.wm.restore();
    s.calls.length = 0;
    return s;
  };

  it('a tab reorder / open / close (projectIds) saves with no wait', async () => {
    const { wm, calls } = await armed();
    wm.update('w1', { projectIds: ['p2', 'p1'] });
    await vi.advanceTimersByTimeAsync(0);
    expect(calls).toEqual(['save:w1:p2,p1']);
  });

  it('moving a project to another window saves both windows with no wait', async () => {
    const { wm, calls } = await armed();
    wm.moveProject('p2', 'w2');
    await vi.advanceTimersByTimeAsync(0);
    expect(calls.filter((c) => c.startsWith('save:')).sort()).toEqual(['save:w1:p1', 'save:w2:p3,p2']);
  });

  it('a resize still waits for the debounce', async () => {
    const { wm, calls, handle } = await armed();
    handle('w1').setBounds({ x: 5, y: 5, width: 900, height: 600 });
    handle('w1').fire('bounds-changed');
    await vi.advanceTimersByTimeAsync(399);
    expect(calls).toEqual([]);
    await vi.advanceTimersByTimeAsync(1);
    expect(calls).toEqual(['save:w1:p1,p2']);
    wm.update('w1', { activeProjectId: 'p2' }); // not structural: debounced too
    await vi.advanceTimersByTimeAsync(399);
    expect(calls).toHaveLength(1);
  });
});

// IDX-731: every pushed window state carries a number and the renderer change it already includes.
describe('WindowManager window-state sequence numbers (IDX-731)', () => {
  const pushes = (h: FakeHandle) => h.sent.filter(([c]) => c === IPC.windowState).map(([, s]) => s as { seq: number; rev: number; projectIds: string[] });

  it('numbers each push 1, 2, 3 ... per window', async () => {
    const { wm, handle } = await restored();
    wm.moveProject('p2', 'w3');
    wm.moveProject('p3', 'w1');
    expect(pushes(handle('w1')).map((p) => p.seq)).toEqual([1, 2]);
    expect(pushes(handle('w3')).map((p) => p.seq)).toEqual([1, 2]);
  });

  it('a push says which renderer change it includes (rev), 0 before any', async () => {
    const { wm, handle } = await restored();
    wm.moveProject('p2', 'w3');
    expect(pushes(handle('w3')).at(-1)!.rev).toBe(0);
    wm.update('w3', { activeProjectId: 'p3', rev: 41, seenSeq: 1 });
    wm.moveProject('p1', 'w3');
    expect(pushes(handle('w3')).at(-1)).toMatchObject({ rev: 41, projectIds: ['p3', 'p2', 'p1'] });
  });

  it('rev and seenSeq never reach the saved model', async () => {
    const { wm } = await restored();
    wm.update('w1', { activeProjectId: 'p1', rev: 5, seenSeq: 0 });
    expect(JSON.stringify(wm.getState('w1')?.layout ?? null)).not.toMatch(/rev|seenSeq/);
  });

  it('IDX-1143: the save a move writes at once carries the number of the push that went with it (a late host echo is a duplicate)', async () => {
    const { wm, handle, persister } = await restored();
    const stamped: Array<{ id: string; seq: number | undefined }> = [];
    const real = persister.scheduleNow.bind(persister);
    vi.spyOn(persister, 'scheduleNow').mockImplementation((id, snap) => { stamped.push({ id, seq: (snap() as { seq?: number } | undefined)?.seq }); real(id, snap); });
    wm.moveProject('p2', 'w3');
    const w3 = stamped.find((s) => s.id === 'w3');
    const w1 = stamped.find((s) => s.id === 'w1');
    expect(w3?.seq).toBe(pushes(handle('w3')).at(-1)!.seq);
    expect(w1?.seq).toBe(pushes(handle('w1')).at(-1)!.seq);
  });

  it('a tab list from before the latest push cannot drop a project main just moved in', async () => {
    const { wm, handle } = await restored();
    wm.moveProject('p2', 'w3');
    const seq = pushes(handle('w3')).at(-1)!.seq;
    wm.update('w3', { projectIds: ['p3'], activeProjectId: 'p3', rev: 12, seenSeq: seq - 1 });
    expect(wm.getState('w3')?.projectIds).toEqual(['p3', 'p2']);
    expect(pushes(handle('w3')).at(-1)!.projectIds).toEqual(['p3', 'p2']);
  });

  it('a change made before the window saw main\'s latest push gets the merged state sent back; one made after does not', async () => {
    const { wm, handle } = await restored();
    wm.moveProject('p2', 'w3'); // w3 push 1
    const before = pushes(handle('w3')).length;
    wm.update('w3', { activeProjectId: 'p3', rev: 10, seenSeq: 1 }); // saw push 1: nothing to send
    expect(pushes(handle('w3'))).toHaveLength(before);
    wm.moveProject('p1', 'w3'); // push 2
    wm.update('w3', { activeProjectId: 'p2', rev: 11, seenSeq: 1 }); // made before push 2 arrived
    const last = pushes(handle('w3')).at(-1)!;
    expect(last).toMatchObject({ seq: 3, rev: 11 });
  });

  it('a change with an older rev cannot overwrite the project already applied (IDX-576)', async () => {
    const { wm } = await restored();
    wm.update('w1', { activeProjectId: 'p2', rev: 10, seenSeq: 0 });
    wm.update('w1', { activeProjectId: 'p1', rev: 9, seenSeq: 0 });
    expect(wm.getState('w1')?.activeProjectId).toBe('p2');
    expect(wm.pushNumbers('w1').rev).toBe(10);
  });

  it('ticket 719: a detached window comes back on its display, and Re-attach puts its project in the main window', async () => {
    const second = { id: 2, area: { x: 2000, y: 0, width: 2560, height: 1440 } };
    const main: SavedWindow = { ...win('w1', ['p1']), layout: { windowRole: 'main' } };
    const detached: SavedWindow = { ...win('w2', ['p2']), bounds: { x: 100, y: 80, width: 900, height: 700 }, layout: { windowRole: 'detached' } };
    const created: FakeHandle[] = [];
    const factory: WindowFactory = {
      create: (id, b) => { const h = new FakeHandle(id, b, false); created.push(h); return h; },
      workAreas: () => [AREA, second.area],
      displays: () => [{ id: 0, area: AREA }, second],
    };
    const wm = new WindowManager({
      factory,
      host: { windowList: async () => [main, detached], projectList: async () => [proj('p1'), proj('p2')], windowRegister: async () => {}, windowUnregister: async () => {} },
      persister: new WindowPersister(async () => {}, 0, () => {}),
      newId: () => 'new-x', log: () => {},
      // The host row is stale (x 100). The roster was written as the window moved: display 2 has since shifted from x 1000 to x 2000.
      roster: { read: () => [{ id: 'w2', role: 'detached', bounds: { x: 1100, y: 80, width: 900, height: 700 }, displayId: 2, originX: 1000, originY: 0, projectIds: ['p2'], activeProjectId: 'p2', closed: false }], write: () => {} },
    });
    await wm.restore();
    const back = wm.describe().find((w) => w.id === 'w2');
    expect(back?.role).toBe('detached');
    expect(back?.bounds.x).toBe(1100 + (2000 - 1000));
    expect(wm.reattach('p2')).toMatchObject({ ok: true, windowId: 'w1' });
    expect(wm.getState('w1')?.projectIds).toEqual(['p1', 'p2']);
    expect(wm.getState('w2')).toBeUndefined();
    expect(created.find((h) => h.windowId === 'w2')?.destroyed).toBe(true);
  });

  it('a window\'s numbers are forgotten when it closes', async () => {
    const { wm, handle } = await restored();
    wm.moveProject('p2', 'w3');
    handle('w3').close();
    expect(wm.getState('w3')).toBeUndefined();
  });
});

describe('IDX-1710: a window whose page died keeps its projects', () => {
  it('reloads the page when its process is gone, and logs why', async () => {
    const logs: string[] = [];
    const s = setup([win('w1', ['p1', 'p2'], 'p2')], [proj('p1'), proj('p2')]);
    (s.wm as unknown as { d: { log: (l: string, m: string) => void } }).d.log = (l, m) => { logs.push(`${l} ${m}`); };
    await s.wm.restore();
    s.handle('w1').pageGone('killed', 15);
    expect(s.handle('w1').reloads).toBe(1);
    expect(logs.some((l) => l.startsWith('error') && l.includes('w1') && l.includes('killed') && l.includes('exit 15'))).toBe(true);
  });

  it('stops reloading a page that keeps dying (no crash loop)', async () => {
    const s = setup([win('w1', ['p1'])], [proj('p1')]);
    await s.wm.restore();
    for (let i = 0; i < 10; i++) s.handle('w1').pageGone('crashed', 11);
    expect(s.handle('w1').reloads).toBe(WINDOW_PAGE_RECOVERY.maxReloads);
  });

  it('closing a window whose page is gone does not save an empty strip: the next start brings its projects back', async () => {
    // Rahul, 13 Dec 2026: an agent's `pkill -f "server.py" -0` killed the window's page; the blank window was closed 40 s
    // later and its 7 projects were saved as [] with the closed mark, so neither the restart nor anything else brought them back.
    const s = setup([win('w1', ['p1', 'p2'], 'p2'), win('w3', ['p3'])], [proj('p1'), proj('p2'), proj('p3')]);
    await s.wm.restore();
    s.calls.length = 0;
    s.handle('w1').pageGone('killed', 15);
    s.handle('w1').close();
    await s.persister.flush();
    expect(s.calls).not.toContain('save:w1:');
    expect(s.calls).toContain('save:w1:p1,p2');
    // ⌘⇧T still brings it back in this run, and the kept record is then retired (no second window with the same tabs at the next start).
    expect(s.wm.canReopenClosed()).toBe(true);
    const id = await s.wm.reopenClosed();
    expect(s.wm.getState(id!)).toMatchObject({ projectIds: ['p1', 'p2'] });
    expect(s.calls).toContain('unregister:w1');
  });

  it('a kept project opened again in a live window leaves the kept record, so the next start does not take it back', async () => {
    const s = setup([win('w1', ['p1', 'p2'], 'p2'), win('w3', ['p3'])], [proj('p1'), proj('p2'), proj('p3')]);
    await s.wm.restore();
    s.handle('w1').pageGone();
    s.handle('w1').close();
    await s.persister.flush();
    s.calls.length = 0;
    // Rahul reopened his projects by hand in another window.
    s.wm.openNew(['p2']);
    await s.persister.flush();
    expect(s.calls).toContain('save:w1:p1');
    s.wm.openNew(['p1']);
    await s.persister.flush();
    expect(s.calls).toContain('unregister:w1');
  });

  it('a page that loaded again is healthy: closing it afterwards is an ordinary close', async () => {
    const s = await restored();
    s.handle('w1').pageGone();
    s.handle('w1').pageLoaded();
    s.handle('w1').close();
    await s.persister.flush();
    expect(s.calls).toContain('save:w1:');
  });

  it('a page that ends while its window closes or the app quits is not reloaded', async () => {
    const a = await restored();
    a.handle('w1').fire('close');
    a.handle('w1').pageGone('clean-exit', 0);
    expect(a.handle('w1').reloads).toBe(0);
    const b = await restored();
    b.wm.setQuitting();
    b.handle('w1').pageGone('killed', 15);
    expect(b.handle('w1').reloads).toBe(0);
  });
});
