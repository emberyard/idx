import { describe, expect, it, vi } from 'vitest';
import { VIEW_WINDOW } from '@idx/protocol/config-desktop';
import { viewTargetKey } from '@idx/protocol/schemas';
import type { ProjectSummary } from '../host/host-api';
import type { Rect } from './bounds';
import { WindowPersister } from './persister';
import { planRestore } from './restore-planner';
import type { SavedWindow, ViewRecord, ViewSpec, WindowKind } from './types';
import { ViewController } from './view-controller';
import { WindowManager, type WindowFactory, type WindowHandle, type WindowHandleEvent } from './window-manager';

const AREA = { x: 0, y: 25, width: 1728, height: 1092 };
const AREA2 = { x: 1728, y: 0, width: 3840, height: 2135 };
const BOUNDS = { x: 100, y: 100, width: 1200, height: 800 };
let nextNative = 1;

class FakeHandle implements WindowHandle {
  readonly nativeId = nextNative++;
  destroyed = false;
  focusedFlag = false;
  private readonly handlers = new Map<WindowHandleEvent, Array<() => void>>();
  constructor(public readonly windowId: string, public bounds: Rect, public readonly kind: WindowKind) {}
  getBounds(): Rect { return { ...this.bounds }; }
  setBounds(b: Rect): void { this.bounds = { ...b }; }
  isDestroyed(): boolean { return this.destroyed; }
  isFocused(): boolean { return this.focusedFlag; }
  focus(): void { this.focusedFlag = true; }
  close(): void { if (this.destroyed) return; this.fire('close'); this.destroyed = true; this.fire('closed'); }
  send(): void {}
  on(event: WindowHandleEvent, cb: () => void): void { this.handlers.set(event, [...(this.handlers.get(event) ?? []), cb]); }
  fire(event: WindowHandleEvent): void { for (const cb of this.handlers.get(event) ?? []) cb(); }
}

/** In-memory host with the real host's view rules (one row per target; unregister cascades). */
function fakeHost(saved: SavedWindow[], projects: ProjectSummary[], views: ViewRecord[] = [], sessions: string[] = ['s1', 's2']) {
  const windows = new Map(saved.map((w) => [w.id, w]));
  let n = 0;
  const host = {
    views,
    windows,
    windowList: vi.fn(async () => [...windows.values()]),
    projectList: vi.fn(async () => projects),
    windowRegister: vi.fn(async (w: SavedWindow) => { windows.set(w.id, w); }),
    windowUnregister: vi.fn(async (id: string) => {
      windows.delete(id);
      for (let i = views.length - 1; i >= 0; i--) if (views[i]!.windowId === id) views.splice(i, 1);
    }),
    sessionTitles: vi.fn(async () => Object.fromEntries(sessions.map((s) => [s, s]))),
    viewList: vi.fn(async () => views.map((v) => ({ ...v }))),
    viewOpen: vi.fn(async (spec: ViewSpec, windowId: string, homeWindowId: string | null) => {
      const found = views.find((v) => viewTargetKey(v) === viewTargetKey(spec));
      if (found) return { view: { ...found }, existing: true };
      const view: ViewRecord = { ...spec, id: `v${++n}`, windowId, homeWindowId };
      views.push(view);
      return { view: { ...view }, existing: false };
    }),
    viewClose: vi.fn(async (id: string) => { const i = views.findIndex((v) => v.id === id); if (i >= 0) views.splice(i, 1); }),
    viewLocate: vi.fn(async (q: { sessionId?: string }) => views.find((v) => v.ref.sessionId === q.sessionId) ?? null),
  };
  return host;
}

const win = (id: string, projectIds: string[], extra: Partial<SavedWindow> = {}): SavedWindow =>
  ({ id, bounds: BOUNDS, projectIds, activeProjectId: projectIds[0] ?? null, layout: null, ...extra });
const proj = (id: string, archived = false): ProjectSummary => ({ id, name: id.toUpperCase(), archived });
const chat = (sessionId = 's1', projectId = 'p1'): ViewSpec => ({ kind: 'session', projectId, ref: { sessionId } });
const flush = () => new Promise((r) => setTimeout(r, 0));

async function setup(saved: SavedWindow[] = [win('w1', ['p1']), win('w2', ['p2'])], views: ViewRecord[] = [], areas: Rect[] = [AREA]) {
  const host = fakeHost(saved, [proj('p1'), proj('p2')], views);
  const persister = new WindowPersister(async () => {}, 0, () => {});
  const created: FakeHandle[] = [];
  const factory: WindowFactory = {
    create: (id, b, kind = 'project') => { const h = new FakeHandle(id, b, kind); created.push(h); return h; },
    workAreas: () => areas,
  };
  let n = 0;
  const wm = new WindowManager({ factory, host, persister, newId: () => `new-${++n}`, log: () => {}, viewHost: host });
  const docked: Array<{ windowId: string; view: ViewRecord; fresh: boolean }> = [];
  const vc = new ViewController({ windows: wm, host, docked: (windowId, view, fresh) => docked.push({ windowId, view, fresh }), log: () => {} });
  wm.onEvent((e) => { if (e.type === 'view-window-closing') void vc.onViewWindowClosing(e.windowId); });
  await wm.restore();
  const handle = (id: string) => created.filter((h) => h.windowId === id).at(-1)!;
  const open = () => created.filter((h) => !h.destroyed);
  return { wm, vc, host, created, handle, open, docked };
}

/** The invariant: one placement per view, and every placement is an open view window. */
function assertInvariant(s: Awaited<ReturnType<typeof setup>>) {
  const keys = s.host.views.map((v) => viewTargetKey(v));
  expect(new Set(keys).size).toBe(keys.length);
  for (const v of s.host.views) expect(s.wm.kindOf(v.windowId), `view ${v.id} is in an open view window`).toBe('view');
}

describe('pop out (IDX-7)', () => {
  it('opens a view window beside the source and places the view there', async () => {
    const s = await setup();
    const r = await s.vc.popOut('w1', chat());
    expect(r).toMatchObject({ ok: true, existing: false });
    const id = r.ok ? r.windowId : '';
    expect(s.wm.kindOf(id)).toBe('view');
    expect(s.handle(id).kind).toBe('view');
    expect(s.handle(id).bounds).toMatchObject({ width: VIEW_WINDOW.defaultSize.width, height: VIEW_WINDOW.defaultSize.height });
    expect(s.host.views).toEqual([expect.objectContaining({ kind: 'session', windowId: id, homeWindowId: 'w1' })]);
    expect(s.host.windows.get(id)?.kind).toBe('view');
    expect(s.handle(id).focusedFlag).toBe(true);
    assertInvariant(s);
  });

  it('a second pop-out of the same view focuses its window instead of copying it', async () => {
    const s = await setup();
    const first = await s.vc.popOut('w1', chat());
    s.handle(first.ok ? first.windowId : '').focusedFlag = false;
    const count = s.open().length;
    const again = await s.vc.popOut('w1', chat());
    expect(again).toEqual({ ok: true, windowId: first.ok ? first.windowId : '', existing: true });
    expect(s.open().length).toBe(count);
    expect(s.handle(first.ok ? first.windowId : '').focusedFlag).toBe(true);
    assertInvariant(s);
  });

  it('a view window holds no projects: moves onto it are refused and its renderer cannot claim one', async () => {
    const s = await setup();
    const r = await s.vc.popOut('w1', chat());
    const id = r.ok ? r.windowId : '';
    expect(s.wm.moveProject('p2', id)).toEqual({ ok: false, reason: 'a view window holds no projects' });
    s.wm.update(id, { projectIds: ['p1'], activeProjectId: 'p1' });
    expect(s.wm.windowOf('p1')).toBe('w1');
    expect(s.wm.getState(id)?.projectIds).toEqual([]);
    expect(s.wm.list().map((w) => w.id)).toEqual(['w1', 'w2']);
    expect(s.wm.hint()?.id).toBe('w1');
  });
});

describe('dock back (IDX-7)', () => {
  it('returns the view to its source window and closes the view window', async () => {
    const s = await setup();
    const r = await s.vc.popOut('w1', chat());
    const id = r.ok ? r.windowId : '';
    const viewId = s.host.views[0]!.id;
    expect(await s.vc.dock(viewId)).toBe('w1');
    expect(s.host.views).toEqual([]);
    expect(s.handle(id).destroyed).toBe(true);
    expect(s.host.windows.has(id)).toBe(false);
    expect(s.docked).toEqual([{ windowId: 'w1', view: expect.objectContaining({ id: viewId }), fresh: false }]);
    expect(s.handle('w1').focusedFlag).toBe(true);
  });

  it('closing the popped window docks it back; nothing is lost', async () => {
    const s = await setup();
    const r = await s.vc.popOut('w1', { kind: 'terminal', projectId: 'p1', ref: { terminalId: 't1', launch: { type: 'shell' } } });
    const id = r.ok ? r.windowId : '';
    s.handle(id).close();
    await flush(); await flush();
    expect(s.docked).toEqual([{ windowId: 'w1', view: expect.objectContaining({ kind: 'terminal', ref: { terminalId: 't1', launch: { type: 'shell' } } }), fresh: false }]);
    expect(s.host.views).toEqual([]);
    expect(s.host.windows.has(id)).toBe(false);
  });

  it('source window closed: goes to the window that now holds the project, else opens a project window', async () => {
    const s = await setup();
    await s.vc.popOut('w1', chat());
    s.handle('w1').close(); // user closes the source (p1 leaves every window)
    expect(await s.vc.dock(s.host.views[0]!.id)).toMatch(/^new-/);
    expect(s.docked.at(-1)).toMatchObject({ fresh: true });
    const fresh = s.docked.at(-1)!.windowId;
    expect(s.wm.windowOf('p1')).toBe(fresh);
    // Now p1 lives in `fresh`: popping out from there and docking goes back there.
    await s.vc.popOut(fresh, chat('s2'));
    expect(await s.vc.dock(s.host.views[0]!.id)).toBe(fresh);
  });

  it('the project moved to another window meanwhile: dock follows the project', async () => {
    const s = await setup([win('w1', ['p1', 'p2'])]);
    await s.vc.popOut('w1', chat());
    const w2 = s.wm.openNew([]);
    s.wm.moveProject('p1', w2);
    expect(await s.vc.dock(s.host.views[0]!.id)).toBe(w2);
  });

  it('a double dock is a no-op the second time', async () => {
    const s = await setup();
    await s.vc.popOut('w1', chat());
    const id = s.host.views[0]!.id;
    await Promise.all([s.vc.dock(id), s.vc.dock(id)]);
    expect(s.docked).toHaveLength(1);
  });
});

describe('attention routing (IDX-7)', () => {
  it('finds the view window of a popped-out session, and none for a session at home', async () => {
    const s = await setup();
    const r = await s.vc.popOut('w1', chat('s1'));
    expect(await s.vc.windowOfSession('s1')).toBe(r.ok ? r.windowId : '');
    expect(await s.vc.windowOfSession('s2')).toBeUndefined();
    expect(await s.vc.focusView(s.host.views[0]!.id)).toBe(true);
  });
});

describe('restore (IDX-7)', () => {
  const vw = (id: string, bounds: Rect = { x: 2000, y: 300, width: 760, height: 860 }): SavedWindow => win(id, [], { kind: 'view', bounds, activeProjectId: null });
  const view = (id: string, windowId: string, spec: ViewSpec = chat()): ViewRecord => ({ ...spec, id, windowId, homeWindowId: 'w1' });

  it('reopens view windows at their saved bounds on the second display, with kind view', async () => {
    const s = await setup([win('w1', ['p1']), vw('vw1')], [view('v1', 'vw1')], [AREA, AREA2]);
    expect(s.handle('vw1').kind).toBe('view');
    expect(s.handle('vw1').bounds).toEqual({ x: 2000, y: 300, width: 760, height: 860 });
    expect(s.wm.kindOf('vw1')).toBe('view');
    assertInvariant(s);
  });

  it('a view window on an unplugged display comes back on screen', async () => {
    const s = await setup([win('w1', ['p1']), vw('vw1')], [view('v1', 'vw1')], [AREA]);
    const b = s.handle('vw1').bounds;
    expect(b.x + b.width).toBeLessThanOrEqual(AREA.x + AREA.width);
    expect(b.width).toBe(760);
  });

  it('drops views whose session is gone, skips a view window left empty, and closes orphan rows', async () => {
    const s = await setup(
      [win('w1', ['p1']), vw('vw1'), vw('vw2')],
      [view('v1', 'vw1', chat('gone')), view('v2', 'vw2', chat('s2')), view('v3', 'nowhere', chat('s1'))],
    );
    expect(s.open().map((h) => h.windowId).sort()).toEqual(['vw2', 'w1']);
    expect(s.host.views.map((v) => v.id)).toEqual(['v2']);
    assertInvariant(s);
  });

  it('IDX-1587: a CEO or Team Lead window (a view by role, no chat id) restores after a relaunch, even with no chat yet', async () => {
    const lead: ViewSpec = { kind: 'session', projectId: 'p1', ref: { master: 'project' } };
    const s = await setup([win('w1', ['p1']), vw('vw1')], [view('v1', 'vw1', lead)]);
    expect(s.open().map((h) => h.windowId).sort()).toEqual(['vw1', 'w1']);
    expect(s.host.views.map((v) => v.id)).toEqual(['v1']);
    assertInvariant(s);
  });

  it('a view window restores even when its home window does not; dock back then opens the project', async () => {
    const s = await setup([vw('vw1')], [view('v1', 'vw1')]);
    expect(s.wm.kindOf('vw1')).toBe('view');
    // The early-window rule never turns a view window into the Home window: a fresh project window opens too.
    expect(s.open().some((h) => h.kind === 'project')).toBe(true);
    expect(await s.vc.dock('v1')).toBeDefined();
    expect(s.wm.windowOf('p1')).toBeDefined();
  });

  it('planRestore: project windows first, view windows second, clamped with the view minimum', () => {
    const plan = planRestore([vw('vw1', { x: 9000, y: 9000, width: 300, height: 200 }), win('w1', ['p1'])], new Set(['p1']), [AREA],
      { min: { width: 720, height: 480 }, topBarPx: 52, viewMin: VIEW_WINDOW.minSize }, { views: [view('v1', 'vw1')], liveSessionIds: new Set(['s1']) });
    expect(plan.open.map((w) => w.id)).toEqual(['w1', 'vw1']);
    expect(plan.open[1]!.bounds.width).toBe(VIEW_WINDOW.minSize.width);
    expect(plan.dropViews).toEqual([]);
  });
});

describe('invariant under random pop-out / dock / close / pop-again sequences', () => {
  it('a view is never in two windows, and every placement is an open view window', async () => {
    const s = await setup();
    const specs: ViewSpec[] = [chat('s1'), chat('s2'), { kind: 'terminal', projectId: 'p1', ref: { terminalId: 't1' } }, { kind: 'diff', projectId: 'p2', ref: {} }, { kind: 'file', projectId: 'p2', ref: { path: 'a.ts' } }];
    let seed = 7;
    const rnd = (n: number) => { seed = (seed * 1103515245 + 12345) % 2 ** 31; return seed % n; };
    for (let i = 0; i < 200; i++) {
      const op = rnd(4);
      const spec = specs[rnd(specs.length)]!;
      if (op === 0 || op === 1) await s.vc.popOut(spec.projectId === 'p1' ? (s.wm.windowOf('p1') ?? 'w1') : (s.wm.windowOf('p2') ?? 'w2'), spec);
      else if (op === 2 && s.host.views.length > 0) await s.vc.dock(s.host.views[rnd(s.host.views.length)]!.id);
      else if (op === 3 && s.host.views.length > 0) { s.handle(s.host.views[rnd(s.host.views.length)]!.windowId).close(); await flush(); await flush(); }
      assertInvariant(s);
    }
  });
});

describe('double trigger (IDX-7)', () => {
  it('two pop-outs of one view at the same time share one window', async () => {
    const s = await setup();
    const [a, b] = await Promise.all([s.vc.popOut('w1', chat()), s.vc.popOut('w1', chat())]);
    expect(a.ok && b.ok && a.windowId === b.windowId).toBe(true);
    expect(s.open().filter((h) => h.kind === 'view')).toHaveLength(1);
    assertInvariant(s);
  });
});

describe('verify-refute findings (IDX-7)', () => {
  it('a view window closed before view.open lands leaves no orphan row', async () => {
    const s = await setup();
    let release!: () => void;
    const gate = new Promise<void>((r) => { release = r; });
    const real = s.host.viewOpen.getMockImplementation()!;
    s.host.viewOpen.mockImplementationOnce(async (...a) => { await gate; return real(...a); });
    const p = s.vc.popOut('w1', chat());
    await flush();
    s.open().find((h) => h.kind === 'view')!.close();
    release();
    expect(await p).toMatchObject({ ok: false });
    await flush();
    expect(s.host.views).toEqual([]);
  });

  it('a dock that starts while quitting leaves the view in place and opens nothing', async () => {
    const s = await setup();
    await s.vc.popOut('w1', chat());
    s.handle('w1').close();
    s.wm.setQuitting();
    const before = s.created.length;
    expect(await s.vc.dock(s.host.views[0]!.id)).toBeUndefined();
    expect(s.created.length).toBe(before);
    expect(s.host.views).toHaveLength(1);
  });

  it('views unreadable at restore: view windows are skipped but not pruned (they come back next launch)', async () => {
    const host = fakeHost([win('w1', ['p1']), win('vw1', [], { kind: 'view', activeProjectId: null })], [proj('p1')], [{ ...chat(), id: 'v1', windowId: 'vw1', homeWindowId: 'w1' }]);
    host.viewList.mockRejectedValueOnce(new Error('socket hiccup'));
    const persister = new WindowPersister(async () => {}, 0, () => {});
    const factory: WindowFactory = { create: (id, b, kind = 'project') => new FakeHandle(id, b, kind), workAreas: () => [AREA] };
    const wm = new WindowManager({ factory, host, persister, newId: () => 'n', log: () => {}, viewHost: host });
    await wm.restore();
    expect(host.windows.has('vw1')).toBe(true);
    expect(host.views).toHaveLength(1);
  });
});
