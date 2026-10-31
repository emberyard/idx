import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { AppWindow, PanelLayout } from '@idx/protocol/schemas';
import { WindowService } from '../src/windows/window-service.js';
import { clearRowProblems, rowProblems } from '../src/util/tolerant.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());
const bounds = { x: 10, y: 20, width: 1200, height: 800 };

describe('WindowService', () => {
  it('registers with a generated id and lists in registration order', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    const a = windows.register({ bounds, projectIds: ['p1'], activeProjectId: 'p1', layout: {} });
    const b = windows.register({ bounds, projectIds: [], activeProjectId: null, layout: {} });
    expect(a.id).toMatch(/[0-9a-f-]{36}/);
    expect(windows.list().map((w) => w.id)).toEqual([a.id, b.id]);
  });

  it('upserts when re-registering a known id (desktop restore)', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'w1', bounds, projectIds: ['p1'], activeProjectId: 'p1', layout: {} });
    windows.register({ id: 'w1', bounds: { ...bounds, x: 99 }, projectIds: ['p1'], activeProjectId: 'p1', layout: {} });
    expect(windows.list()).toHaveLength(1);
    expect(windows.get('w1').bounds.x).toBe(99);
  });

  it('merges partial layout saves and keeps the active project valid', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'w1', bounds, projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { rightPanel: 'files' } });
    const saved = windows.saveLayout({ id: 'w1', layout: { rightPanel: 'browser', extra: true } });
    expect(saved).toEqual({ id: 'w1', bounds, projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { rightPanel: 'browser', extra: true } });
    const moved = windows.saveLayout({ id: 'w1', projectIds: ['p1', 'p1'] });
    expect(moved.projectIds).toEqual(['p1']);
    expect(moved.activeProjectId).toBe('p1');
    expect(windows.saveLayout({ id: 'w1', projectIds: [] }).activeProjectId).toBeNull();
  });

  it('keeps activeProjectId null on a window with projects (Home, IDX-25) through save, list and window.changed', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'w1', bounds, projectIds: ['p1', 'p2'], activeProjectId: null, layout: {} });
    expect(windows.get('w1').activeProjectId).toBeNull();
    windows.saveLayout({ id: 'w1', activeProjectId: 'p2' });
    const home = windows.saveLayout({ id: 'w1', activeProjectId: null });
    expect(home).toMatchObject({ projectIds: ['p1', 'p2'], activeProjectId: null });
    expect(windows.list()[0]?.activeProjectId).toBeNull();
    // A later layout-only save does not refill it either.
    expect(windows.saveLayout({ id: 'w1', layout: { rightPanel: 'files' } }).activeProjectId).toBeNull();
    const last = env.events.filter((e) => e.event === 'window.changed').at(-1)?.payload as { window: AppWindow };
    expect(last.window.activeProjectId).toBeNull();
    // A stale active id still falls back to the first project.
    expect(windows.saveLayout({ id: 'w1', activeProjectId: 'gone' }).activeProjectId).toBe('p1');
  });

  it('unregisters and 404s unknown windows', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'w1', bounds, projectIds: [], activeProjectId: null, layout: {} });
    windows.unregister('w1');
    expect(windows.list()).toEqual([]);
    expect(() => windows.saveLayout({ id: 'w1' })).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });

  it('persists projectIds/activeProjectId from saveLayout and broadcasts window.changed on every write', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'w1', bounds, projectIds: [], activeProjectId: null, layout: {} });
    windows.saveLayout({ id: 'w1', projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { sidebarCollapsed: true } });
    expect(windows.list()).toEqual([{ id: 'w1', bounds, projectIds: ['p1', 'p2'], activeProjectId: 'p2', layout: { sidebarCollapsed: true } }]);
    windows.unregister('w1');
    const changed = env.events.filter((e) => e.event === 'window.changed').map((e) => (e.payload as { window: { projectIds: string[] } }).window.projectIds);
    expect(changed).toEqual([[], ['p1', 'p2'], ['p1', 'p2']]);
  });

  it('round-trips dragged sizes (IDX-13) through saveLayout, SQLite and a fresh service (restore)', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'w1', bounds, projectIds: ['p1'], activeProjectId: 'p1', layout: { sidebarWidth: 256 } });
    const layout = PanelLayout.parse({ sidebarCollapsed: false, rightPanel: 'terminal', rightPanelTab: 'terminal', sidebarWidth: 216, rightPanelWidth: 740, composerMaxHeight: 370 });
    windows.saveLayout({ id: 'w1', layout });
    const restored = new WindowService(env.deps).list();
    expect(restored).toEqual([{ id: 'w1', bounds, projectIds: ['p1'], activeProjectId: 'p1', layout }]);
    expect(AppWindow.parse(restored[0]).layout).toMatchObject({ sidebarWidth: 216, rightPanelWidth: 740, composerMaxHeight: 370 });
    // A later save of only other keys replaces the layout object as sent (the renderer always sends the whole layout).
    windows.saveLayout({ id: 'w1', projectIds: ['p1', 'p2'] });
    expect(new WindowService(env.deps).list()[0]?.layout).toEqual(layout);
  });

  it('IDX-550: a row with unreadable JSON is skipped and recorded; the others still list; the raw value stays in the database', () => {
    env = makeTestEnv();
    clearRowProblems();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'good', bounds, projectIds: ['p1'], activeProjectId: 'p1', layout: {} });
    const ins = env.deps.db.prepare('INSERT INTO windows (id, bounds, project_ids, active_project_id, layout, updated_at) VALUES (?, ?, ?, ?, ?, 1)');
    ins.run('bad-json', '{oops', '[]', null, '{}');
    ins.run('bad-shape', '"just a string"', '[]', null, '{}');
    ins.run('bad-ids', '{"x":0}', '{"not":"a list"}', null, '{}');
    expect(windows.list().map((w) => w.id)).toEqual(['good']);
    expect(rowProblems().map((p) => p.id).sort()).toEqual(['bad-ids', 'bad-json', 'bad-shape']);
    expect(rowProblems().every((p) => p.table === 'windows')).toBe(true);
    expect((env.deps.db.prepare("SELECT bounds FROM windows WHERE id = 'bad-json'").get() as { bounds: string }).bounds).toBe('{oops');
  });
});
