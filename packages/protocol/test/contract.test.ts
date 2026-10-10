import { describe, expect, expectTypeOf, it } from 'vitest';
import type { Project } from '../src/schemas/entities.js';
import { methods, type MethodParams, type MethodResult } from '../src/schemas/methods.js';
import { SessionEvent, events } from '../src/schemas/events.js';

const SPEC_METHODS = [
  'project.list', 'project.create', 'project.createSandbox', 'project.promote', 'project.archive', 'project.open',
  'session.list', 'session.create', 'session.resume', 'session.fork', 'session.send', 'session.interrupt',
  'session.answerPermission', 'session.setModel', 'session.setMode', 'session.rename', 'session.archive',
  'terminal.open', 'terminal.write', 'terminal.resize', 'terminal.close',
  'files.tree', 'files.read', 'files.watch', 'attention.list', 'attention.dismiss',
  'window.register', 'window.saveLayout', 'window.list', 'profile.list', 'host.ping', 'host.version',
];
const ADDED_METHODS = ['session.messages', 'window.unregister', 'files.reveal', 'session.commands', 'session.models', 'session.diff',
  'session.quickStart', 'project.rename', 'settings.get', 'settings.set'];
const SPEC_EVENTS = ['session.event', 'terminal.data', 'attention.changed', 'project.changed', 'files.changed'];

describe('rpc contract', () => {
  it('covers every RPC method in spec §5 plus documented additions', () => {
    for (const m of [...SPEC_METHODS, ...ADDED_METHODS]) expect(methods).toHaveProperty([m]);
    expect(Object.keys(methods).sort()).toEqual([...SPEC_METHODS, ...ADDED_METHODS].sort());
  });

  it('covers every event in spec §5', () => {
    for (const e of SPEC_EVENTS) expect(events).toHaveProperty([e]);
  });

  it('applies defaults when registering a window', () => {
    const parsed = methods['window.register'].params.parse({ bounds: { x: 0, y: 0, width: 800, height: 600 } });
    expect(parsed).toEqual({ bounds: { x: 0, y: 0, width: 800, height: 600 }, projectIds: [], activeProjectId: null, layout: {} });
  });

  it('rejects malformed params', () => {
    expect(methods['session.send'].params.safeParse({ id: 's1' }).success).toBe(false);
    expect(methods['session.answerPermission'].params.safeParse({ id: 's', permissionId: 'p', decision: 'maybe' }).success).toBe(false);
    expect(methods['session.answerPermission'].params.safeParse({ id: 's', permissionId: 'p', decision: 'cancelled' }).success).toBe(false);
  });

  it('validates the quick-chat, rename and settings additions', () => {
    expect(methods['session.quickStart'].params.parse({})).toEqual({});
    expect(methods['session.quickStart'].params.safeParse({ permissionMode: 'yolo' }).success).toBe(false);
    expect(methods['project.rename'].params.safeParse({ id: 'p', name: '   ' }).success).toBe(false);
    expect(methods['project.rename'].params.parse({ id: 'p', name: ' Fix bug ' })).toEqual({ id: 'p', name: 'Fix bug' });
    expect(methods['settings.set'].params.parse({})).toEqual({});
    expect(methods['settings.set'].params.safeParse({ sandboxCleanupDays: -1 }).success).toBe(false);
    expect(methods['settings.get'].result.parse({ sandboxCleanupDays: 14 })).toEqual({ sandboxCleanupDays: 14 });
  });

  it('types params and results from the schemas', () => {
    expectTypeOf<MethodResult<'project.list'>>().toEqualTypeOf<Project[]>();
    expectTypeOf<MethodParams<'session.send'>>().toHaveProperty('input');
  });

  it('discriminates session events, including streaming deltas', () => {
    expect(SessionEvent.parse({ type: 'status', status: 'error', error: 'boom' })).toEqual({ type: 'status', status: 'error', error: 'boom' });
    expect(SessionEvent.parse({ type: 'status', status: 'needs_you', attention: 'question' })).toMatchObject({ attention: 'question' });
    const delta = { type: 'delta', messageId: 'm1', kind: 'text', text: 'Hel' };
    expect(SessionEvent.parse(delta)).toEqual(delta);
    expect(SessionEvent.safeParse({ type: 'nope' }).success).toBe(false);
  });
  it('session.models: catalogue rows carry the resolved id and the default marker (all optional)', () => {
    const r = methods['session.models'].result;
    expect(r.parse([{ value: 'default', displayName: 'Default', resolvedModel: 'fam-a-5-5', isDefault: true }, { value: 'fam-b', displayName: 'Fam B' }]))
      .toEqual([{ value: 'default', displayName: 'Default', resolvedModel: 'fam-a-5-5', isDefault: true }, { value: 'fam-b', displayName: 'Fam B' }]);
    expect(r.safeParse([{ value: '', displayName: 'x' }]).success).toBe(false);
    expect(methods['session.models'].params.parse({})).toEqual({});
  });
  it('session.diff: unified patches per file, binary / too_large without a patch; files_changed carries the diff flag', () => {
    const r = methods['session.diff'].result;
    expect(r.parse([{ path: 'a.ts', patch: '@@ -1 +1 @@\n-a\n+b\n', add: 1, del: 1 }, { path: 'b.png', patch: '', add: 0, del: 0, kind: 'binary' }])).toHaveLength(2);
    expect(r.safeParse([{ path: 'a', patch: '', add: 0, del: 0, kind: 'huge' }]).success).toBe(false);
    expect(methods['session.diff'].params.safeParse({ sessionId: 's1' }).success).toBe(false);
    const msg = methods['session.messages'].result.parse({ messages: [{ id: 'turn:r', sessionId: 's', role: 'system', ts: 1, parts: [{ type: 'files_changed', files: [], diff: true }] }], pendingPermissions: [] });
    expect(msg.messages[0]?.parts[0]).toEqual({ type: 'files_changed', files: [], diff: true });
  });
});
