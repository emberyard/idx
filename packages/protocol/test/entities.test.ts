import { describe, expect, expectTypeOf, it } from 'vitest';
import { randomUUID } from 'node:crypto';
import { methods } from '../src/schemas/methods.js';
import type { DriverMessage, DriverPermission, Part as DriverPart } from '../src/driver.js';
import { HostLock, Message, PanelLayout, Part, Permission, Project, ProjectId, Session, UserInput, AppWindow } from '../src/schemas/entities.js';

const session = {
  id: 's1', projectId: '11111111-1111-4111-8111-111111111111', profileId: 'personal', kind: 'claude', title: 'New session',
  status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false,
};

describe('entities', () => {
  it('accepts only host-made UUIDs as project ids (11 Oct open item)', () => {
    for (const bad of ['p1', '../etc', '__proto__', ' ', '11111111-1111-4111-8111-111111111111/x']) expect(ProjectId.safeParse(bad).success, bad).toBe(false);
    expect(ProjectId.safeParse(randomUUID()).success).toBe(true);
    expect(methods['session.create'].params.safeParse({ projectId: '../x', kind: 'claude' }).success).toBe(false);
    expect(methods['project.open'].params.safeParse({ id: '__proto__' }).success).toBe(false);
  });

  it('parses a project', () => {
    const p = { id: '11111111-1111-4111-8111-111111111111', name: 'demo', path: '/x', kind: 'sandbox', createdAt: 1, lastOpenedAt: 2, pinned: false, archived: false };
    expect(Project.parse(p)).toEqual(p);
    expect(Project.safeParse({ ...p, kind: 'folder' }).success).toBe(false);
  });

  it('parses a session with optional provider fields', () => {
    expect(Session.parse(session)).toEqual(session);
    const full = { ...session, providerSessionId: 'abc', model: 'default', permissionMode: 'plan', lastError: 'x' };
    expect(Session.parse(full)).toEqual(full);
    expect(Session.safeParse({ ...session, status: 'busy' }).success).toBe(false);
  });

  it('IDX-1163: turnStartedAt is optional (an older host sends none) and a number when present', () => {
    expect(Session.safeParse(session).success).toBe(true);
    expect(Session.parse({ ...session, status: 'working', turnStartedAt: 5 }).turnStartedAt).toBe(5);
    expect(Session.safeParse({ ...session, turnStartedAt: 'now' }).success).toBe(false);
  });

  it('activity is optional (an older host sends none) and carries a step with its start', () => {
    expect(Session.safeParse(session).success).toBe(true);
    expect(Session.parse({ ...session, status: 'working', activity: { step: 'Running pnpm test', since: 9 } }).activity).toEqual({ step: 'Running pnpm test', since: 9 });
    expect(Session.safeParse({ ...session, activity: { step: 4, since: 9 } }).success).toBe(false);
  });

  it('discriminates every Part variant', () => {
    const parts = [
      { type: 'text', text: 'hi' },
      { type: 'image', path: '/tmp/a.png' },
      { type: 'tool_use', id: 't1', name: 'Bash', input: { cmd: 'ls' } },
      { type: 'tool_result', id: 't1', output: 'ok', isError: false },
      { type: 'thinking', text: 'hmm' },
      { type: 'worked', durationMs: 192000, toolCount: 7 },
      { type: 'files_changed', files: [{ path: 'a.ts', add: 3, del: 1 }] },
    ];
    for (const part of parts) expect(Part.parse(part)).toEqual(part);
    expect(Part.safeParse({ type: 'video', path: 'x' }).success).toBe(false);
    expect(Message.parse({ id: 'm1', sessionId: 's1', role: 'assistant', parts, ts: 5 }).parts).toHaveLength(7);
  });

  it('carries an optional rewind checkpoint on messages', () => {
    const m = { id: 'm1', sessionId: 's1', role: 'user', parts: [], ts: 5, checkpointId: 'c1' };
    expect(Message.parse(m)).toEqual(m);
  });

  it('parses a permission with an optional resolution and driver detail', () => {
    const p = { id: 'perm1', sessionId: 's1', tool: 'Bash', input: { cmd: 'rm' }, ts: 3 };
    expect(Permission.parse(p)).toEqual(p);
    expect(Permission.parse({ ...p, resolvedAs: 'always' }).resolvedAs).toBe('always');
    expect(Permission.parse({ ...p, resolvedAs: 'cancelled' }).resolvedAs).toBe('cancelled');
    const rich = { ...p, toolUseId: 'tu1', title: 'Run rm?', allowAlways: true, defaultToNo: false, isQuestion: false, blockedPath: '/x' };
    expect(Permission.parse(rich)).toEqual(rich);
  });

  it('keeps unknown layout keys so the renderer can extend PanelLayout', () => {
    expect(PanelLayout.parse({ rightPanel: 'files', custom: 1 })).toEqual({ rightPanel: 'files', custom: 1 });
    const w = { id: 'w1', bounds: { x: -1200, y: 0, width: 1400, height: 900 }, projectIds: ['p1'], activeProjectId: 'p1', layout: {} };
    expect(AppWindow.parse(w)).toEqual(w);
  });

  it('validates user input and the host lockfile shape', () => {
    expect(UserInput.parse({ text: 'go', images: ['/a.png'], delivery: 'queue' }).delivery).toBe('queue');
    expect(HostLock.safeParse({ pid: 1, port: 4000, token: 'short', version: '0.1.0', protocol: 1, startedAt: 1 }).success).toBe(false);
  });

  it('accepts what the SessionDriver contract emits', () => {
    expectTypeOf<DriverPart>().toExtend<Part>();
    expectTypeOf<Omit<DriverMessage, 'partial'>>().toExtend<Message>();
    expectTypeOf<Pick<DriverPermission, 'id' | 'sessionId' | 'tool' | 'input' | 'suggestions'>>().toExtend<Omit<Permission, 'ts'>>();
  });
});
