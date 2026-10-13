import { describe, expect, it, vi } from 'vitest';
import { WINDOW_CASCADE_PX } from '@idx/protocol/config-desktop';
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
}

const win = (id: string, projectIds: string[], active: string | null = projectIds[0] ?? null): SavedWindow =>
  ({ id, bounds: BOUNDS, projectIds, activeProjectId: active, layout: null });
const proj = (id: string, archived = false): ProjectSummary => ({ id, name: id.toUpperCase(), archived });

function setup(saved: SavedWindow[], projects: ProjectSummary[]) {
  const calls: string[] = [];
  const host = {
    windowList: vi.fn(async () => { calls.push('list'); return saved; }),
    projectList: vi.fn(async () => { calls.push('projects'); return projects; }),
    windowRegister: vi.fn(async (w: SavedWindow) => { calls.push(`register:${w.id}`); }),
    windowUnregister: vi.fn(async (id: string) => { calls.push(`unregister:${id}`); }),
  };
  const persister = new WindowPersister(async (w) => { calls.push(`save:${w.id}:${w.projectIds.join(',')}`); }, 0, () => {});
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
    expect(wm.getState('w1')).toEqual({ id: 'w1', projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: null });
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
    expect(handle('w1').sent.at(-1)).toEqual([IPC.windowState, wm.getState('w1')]);
    await persister.flush();
    expect(calls.sort()).toEqual(['save:w1:p1', 'save:w3:p3,p2']);
  });

  it('closes and empties (tombstones) a window emptied by a move', async () => {
    const { wm, calls, handle } = await restored();
    const events: string[] = [];
    wm.onEvent((e) => events.push(e.type));
    expect(wm.moveProject('p3', 'w1', { index: 0 })).toEqual({ ok: true, windowId: 'w1' });
    expect(handle('w3').isDestroyed()).toBe(true);
    expect(calls).toContain('save:w3:');
    expect(wm.count()).toBe(1);
    expect(wm.getState('w1')!.projectIds).toEqual(['p3', 'p1', 'p2']);
    expect(events).toEqual(['project-moved', 'closed']);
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
    expect(handle('w3').isDestroyed()).toBe(true);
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
    const pw = s.wm.openPlace('p3', 'w1', { newWindow: true }).windowId;
    expect(s.wm.roleOf(pw)).toBe('project');
    s.calls.length = 0;
    // The renderer archives p3 on the host, then closes its window (window.close() → a user close).
    projects[2] = proj('p3', true);
    s.handle(pw).close();
    await s.persister.flush();
    expect(s.calls).toContain(`save:${pw}:`);
    expect(s.wm.count()).toBe(1);
    expect(s.wm.roleOf('w1')).toBe('main');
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
    expect(s.wm.getState('w1')).toEqual({ id: 'w1', projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: null });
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

describe('IDX-76 window roles and the one open rule', () => {
  const two = async () => {
    const s = setup([win('w1', ['p1', 'p2'], 'p1')], [proj('p1'), proj('p2'), proj('p3'), proj('p4')]);
    await s.wm.restore();
    return s;
  };
  it('a restored ordinary window is main; "Open in own window" makes a project window that holds the role in its layout', async () => {
    const { wm } = await two();
    expect(wm.roleOf('w1')).toBe('main');
    const out = wm.moveProject('p2', 'new');
    expect(out.ok).toBe(true);
    const id = (out as { windowId: string }).windowId;
    expect(wm.roleOf(id)).toBe('project');
    expect(wm.getState(id)?.layout).toEqual({ dedicatedProjectId: 'p2' });
    expect(wm.moveProject('p4', 'new')).toMatchObject({ ok: true });
  });
  it('the role survives a renderer layout save that does not mention it', async () => {
    const { wm } = await two();
    const id = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    wm.update(id, { layout: { nav: { expanded: [] } } });
    expect(wm.getState(id)?.layout).toEqual({ nav: { expanded: [] }, dedicatedProjectId: 'p2' });
    expect(wm.roleOf(id)).toBe('project');
  });
  it('rule 1: a project open anywhere is focused, never duplicated (here when it is the asking window)', async () => {
    const { wm, handle } = await two();
    const pw = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    handle(pw).focusedFlag = false;
    expect(wm.openPlace('p2', 'w1', { sessionId: 's9' })).toEqual({ windowId: pw, here: false });
    expect(handle(pw).focusedFlag).toBe(true);
    expect(handle(pw).sent).toContainEqual([IPC.focusSession, { projectId: 'p2', sessionId: 's9' }]);
    expect(wm.openPlace('p1', 'w1')).toEqual({ windowId: 'w1', here: true });
    expect(wm.openPlace('p2', 'w1', { newWindow: true }).windowId).toBe(pw);
  });
  it('rule 2: from a main window a project open nowhere opens here (as a tab)', async () => {
    const { wm, created } = await two();
    const before = created.length;
    expect(wm.openPlace('p3', 'w1')).toEqual({ windowId: 'w1', here: true });
    expect(created.length).toBe(before);
  });
  it('rule 3: from a project window it opens in a NEW project window that comes forward, carrying the chat to show', async () => {
    const { wm, handle } = await two();
    const pw = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    const r = wm.openPlace('p3', pw, { sessionId: 's3' });
    expect(r.here).toBe(false);
    expect(r.windowId).not.toBe(pw);
    expect(wm.roleOf(r.windowId)).toBe('project');
    expect(wm.getState(r.windowId)).toMatchObject({ projectIds: ['p3'], layout: { dedicatedProjectId: 'p3', activeSessionByProject: { p3: 's3' } } });
    expect(handle(r.windowId).focusedFlag).toBe(true);
    expect(wm.getState(pw)?.projectIds).toEqual(['p2']);
  });
  it('"Open in new window" forces a new window even from main; dragging a second project into a project window makes it main', async () => {
    const { wm } = await two();
    const r = wm.openPlace('p3', 'w1', { newWindow: true });
    expect(r.here).toBe(false);
    expect(wm.roleOf(r.windowId)).toBe('project');
    wm.moveProject('p1', r.windowId);
    expect(wm.roleOf(r.windowId)).toBe('main');
  });
  it('notifications: defaultOpener is the focused window, else the first main window', async () => {
    const { wm, handle } = await two();
    const pw = (wm.moveProject('p2', 'new') as { windowId: string }).windowId;
    handle(pw).focusedFlag = false;
    handle('w1').focusedFlag = false;
    expect(wm.defaultOpener()).toBe('w1');
    handle(pw).focusedFlag = true;
    expect(wm.defaultOpener()).toBe(pw);
  });
});
