import { afterEach, describe, expect, it } from 'vitest';
import { RpcErrorCode } from '@idx/protocol/rpc';
import { ViewSpec } from '@idx/protocol/schemas';
import { ViewService } from '../src/views/view-service.js';
import { WindowService } from '../src/windows/window-service.js';
import { makeTestEnv, type TestEnv } from './helpers.js';

let env: TestEnv;
afterEach(() => env.cleanup());
const bounds = { x: 10, y: 20, width: 760, height: 860 };
const chat = { kind: 'session' as const, projectId: 'p1', ref: { sessionId: 's1' } };

describe('ViewService (IDX-7)', () => {
  it('opens a view, lists it, locates it and broadcasts view.changed', () => {
    env = makeTestEnv();
    const views = new ViewService(env.deps);
    const { view, existing } = views.open({ spec: chat, windowId: 'vw1', homeWindowId: 'w1' });
    expect(existing).toBe(false);
    expect(view).toMatchObject({ kind: 'session', projectId: 'p1', ref: { sessionId: 's1' }, windowId: 'vw1', homeWindowId: 'w1' });
    expect(views.list()).toEqual([view]);
    expect(views.locate({ sessionId: 's1' })).toEqual(view);
    expect(views.locate({ sessionId: 'other' })).toBeNull();
    expect(env.eventsOf('view.changed')).toEqual([{ view, removed: false }]);
  });

  it('invariant: one placement per target; a second open returns the existing row, never a copy', () => {
    env = makeTestEnv();
    const views = new ViewService(env.deps);
    const first = views.open({ spec: chat, windowId: 'vw1', homeWindowId: 'w1' }).view;
    const again = views.open({ spec: chat, windowId: 'vw2', homeWindowId: 'w2' });
    expect(again).toEqual({ view: first, existing: true });
    expect(views.list()).toHaveLength(1);
    // Different targets are different views; same diff of a project is one target.
    views.open({ spec: { kind: 'terminal', projectId: 'p1', ref: { terminalId: 't1' } }, windowId: 'vw3', homeWindowId: 'w1' });
    views.open({ spec: { kind: 'diff', projectId: 'p1', ref: {} }, windowId: 'vw4', homeWindowId: 'w1' });
    expect(views.open({ spec: { kind: 'diff', projectId: 'p1', ref: {} }, windowId: 'vw5', homeWindowId: 'w1' }).existing).toBe(true);
    views.open({ spec: { kind: 'file', projectId: 'p1', ref: { path: 'a.ts' } }, windowId: 'vw6', homeWindowId: 'w1' });
    expect(views.list()).toHaveLength(4);
    // The database refuses a duplicate target even if a caller bypassed `open`.
    expect(() => env.deps.db.prepare("INSERT INTO views (id, kind, project_id, ref, target_key, window_id, created_at) VALUES ('x','session','p1','{}','session:s1','vw9',1)").run()).toThrow();
  });

  it('moves a view with one row update; close is idempotent and broadcasts removal', () => {
    env = makeTestEnv();
    const views = new ViewService(env.deps);
    const v = views.open({ spec: chat, windowId: 'vw1', homeWindowId: 'w1' }).view;
    expect(views.move(v.id, 'vw2').windowId).toBe('vw2');
    expect(views.list()[0]?.windowId).toBe('vw2');
    views.close(v.id);
    views.close(v.id);
    expect(views.list()).toEqual([]);
    expect(env.eventsOf('view.changed').filter((e) => e.removed)).toHaveLength(1);
    expect(() => views.move(v.id, 'vw3')).toThrow(expect.objectContaining({ code: RpcErrorCode.NotFound }));
  });

  it('a corrupt ref does not keep the other views of that window', () => {
    env = makeTestEnv();
    const views = new ViewService(env.deps);
    env.deps.db.prepare("INSERT INTO views (id, kind, project_id, ref, target_key, window_id, created_at) VALUES ('bad','session','p1','{','session:bad','vw1',1)").run();
    views.open({ spec: chat, windowId: 'vw1', homeWindowId: 'w1' });
    expect(() => views.closeForWindow('vw1')).not.toThrow();
    expect(views.list()).toEqual([]);
    expect(env.deps.db.prepare('SELECT COUNT(*) AS n FROM views').get()).toEqual({ n: 0 });
  });

  it('a view window that leaves the restore set takes its views with it', () => {
    env = makeTestEnv();
    const views = new ViewService(env.deps);
    const windows = new WindowService(env.deps, views);
    windows.register({ id: 'vw1', kind: 'view', bounds, projectIds: [], activeProjectId: null, layout: {} });
    views.open({ spec: chat, windowId: 'vw1', homeWindowId: 'w1' });
    expect(windows.get('vw1').kind).toBe('view');
    windows.unregister('vw1');
    expect(views.list()).toEqual([]);
  });

  it('round-trips the window kind through saveLayout and a fresh service (restart)', () => {
    env = makeTestEnv();
    const windows = new WindowService(env.deps);
    windows.register({ id: 'vw1', kind: 'view', bounds, projectIds: [], activeProjectId: null, layout: {} });
    windows.saveLayout({ id: 'vw1', bounds: { ...bounds, x: 2000 } });
    windows.register({ id: 'w1', bounds, projectIds: ['p1'], activeProjectId: 'p1', layout: {} });
    const restored = new WindowService(env.deps).list();
    expect(restored.find((w) => w.id === 'vw1')).toMatchObject({ kind: 'view', bounds: { x: 2000 } });
    expect(restored.find((w) => w.id === 'w1')?.kind).toBeUndefined();
  });

  it('ViewSpec refuses a spec that names no target', () => {
    expect(ViewSpec.safeParse({ kind: 'session', projectId: 'p1', ref: {} }).success).toBe(false);
    expect(ViewSpec.safeParse({ kind: 'file', projectId: 'p1', ref: {} }).success).toBe(false);
    expect(ViewSpec.safeParse({ kind: 'diff', projectId: 'p1', ref: {} }).success).toBe(true);
  });

  it('archiving a session or project closes its popped-out views', () => {
    env = makeTestEnv();
    const views = new ViewService(env.deps);
    views.open({ spec: chat, windowId: 'vw1', homeWindowId: 'w1' });
    views.open({ spec: { kind: 'diff', projectId: 'p2', ref: {} }, windowId: 'vw2', homeWindowId: 'w1' });
    views.closeForSession('s1');
    expect(views.list().map((v) => v.projectId)).toEqual(['p2']);
    views.closeForProject('p2');
    expect(views.list()).toEqual([]);
  });

  it('a file view is one target whatever spelling its path has', () => {
    env = makeTestEnv();
    const views = new ViewService(env.deps);
    views.open({ spec: { kind: 'file', projectId: 'p1', ref: { path: 'src/a.ts' } }, windowId: 'vw1', homeWindowId: 'w1' });
    for (const path of ['./src/a.ts', 'src//a.ts', 'src/x/../a.ts']) {
      expect(views.open({ spec: { kind: 'file', projectId: 'p1', ref: { path } }, windowId: 'vw2', homeWindowId: 'w1' }).existing).toBe(true);
    }
    expect(views.list()).toHaveLength(1);
  });

  it('IDX-550: a view row with unreadable ref JSON is skipped; the others still list', () => {
    env = makeTestEnv();
    const views = new ViewService(env.deps);
    const good = views.open({ spec: chat, windowId: 'vw1', homeWindowId: 'w1' }).view;
    env.deps.db.prepare("INSERT INTO views (id, kind, project_id, ref, target_key, window_id, home_window_id, created_at) VALUES ('bad', 'session', 'p1', '{nope', 'session:bad', 'vw9', NULL, 2)").run();
    expect(views.list()).toEqual([good]);
  });

  it('IDX-1587: a CEO or Team Lead popped out by role is one placement, found by role and by its chat id', () => {
    env = makeTestEnv();
    const views = new ViewService(env.deps);
    env.deps.db.prepare("INSERT INTO master_chats (project_id, session_id, created_at) VALUES ('p1', 'm1', 1), ('*', 'c1', 1)").run();
    const lead = views.open({ spec: { kind: 'session', projectId: 'p1', ref: { master: 'project' } }, windowId: 'vw1', homeWindowId: 'w1' }).view;
    const ceo = views.open({ spec: { kind: 'session', projectId: 'p1', ref: { master: 'app' } }, windowId: 'vw2', homeWindowId: 'w1' }).view;
    expect(views.open({ spec: { kind: 'session', projectId: 'p1', ref: { master: 'project' } }, windowId: 'vw3', homeWindowId: 'w1' }).existing).toBe(true);
    expect(views.locate({ sessionId: 'm1' })).toEqual(lead);
    expect(views.locate({ sessionId: 'c1' })).toEqual(ceo);
    expect(views.locate({ sessionId: 'other' })).toBeNull();
  });
});
