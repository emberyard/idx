import { describe, expect, expectTypeOf, it } from 'vitest';
import type { DriverMessage, DriverPermission, Part as DriverPart } from '../src/driver.js';
import { HostLock, Message, PanelLayout, Part, Permission, Project, Session, UserInput, AppWindow } from '../src/schemas/entities.js';

const session = {
  id: 's1', projectId: 'p1', profileId: 'personal', kind: 'claude', title: 'New session',
  status: 'idle', createdAt: 1, updatedAt: 1, lastEventAt: 1, pinned: false, archived: false,
};

describe('entities', () => {
  it('parses a project', () => {
    const p = { id: 'p1', name: 'demo', path: '/x', kind: 'sandbox', createdAt: 1, lastOpenedAt: 2, pinned: false, archived: false };
    expect(Project.parse(p)).toEqual(p);
    expect(Project.safeParse({ ...p, kind: 'folder' }).success).toBe(false);
  });

  it('parses a session with optional provider fields', () => {
    expect(Session.parse(session)).toEqual(session);
    const full = { ...session, providerSessionId: 'abc', model: 'default', permissionMode: 'plan', lastError: 'x' };
    expect(Session.parse(full)).toEqual(full);
    expect(Session.safeParse({ ...session, status: 'busy' }).success).toBe(false);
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
