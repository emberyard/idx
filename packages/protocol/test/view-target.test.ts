import { describe, expect, it } from 'vitest';
import { ViewSpec, normalizeViewPath, viewTargetKey } from '../src/schemas/entities.js';

describe('file view paths', () => {
  it('folds a path that stays inside the project', () => {
    expect(normalizeViewPath('./src/a.ts')).toBe('src/a.ts');
    expect(normalizeViewPath('src//a.ts')).toBe('src/a.ts');
    expect(normalizeViewPath('src/x/../a.ts')).toBe('src/a.ts');
    expect(viewTargetKey({ kind: 'file', projectId: 'p1', ref: { path: 'src/x/../a.ts' } })).toBe('file:p1:src/a.ts');
    expect(ViewSpec.safeParse({ kind: 'file', projectId: 'p1', ref: { path: 'src/x/../a.ts' } }).success).toBe(true);
  });
  it('does not treat a path that climbs out of the project as an in-project file', () => {
    expect(normalizeViewPath('../secret')).toBeNull();
    expect(normalizeViewPath('foo/../../secret')).toBeNull();
    expect(viewTargetKey({ kind: 'file', projectId: 'p1', ref: { path: 'secret' } })).toBe('file:p1:secret');
    expect(viewTargetKey({ kind: 'file', projectId: 'p1', ref: { path: 'foo/../../secret' } })).toBeNull();
    expect(viewTargetKey({ kind: 'file', projectId: 'p1', ref: { path: '../secret' } })).toBeNull();
    expect(ViewSpec.safeParse({ kind: 'file', projectId: 'p1', ref: { path: '../secret' } }).success).toBe(false);
  });
});

describe('IDX-1587: a CEO or Team Lead view is keyed by role', () => {
  it('a Team Lead is one target per project, the CEO one target for the app; a chat id still wins', () => {
    expect(viewTargetKey({ kind: 'session', projectId: 'p1', ref: { master: 'project' } })).toBe('master:p1');
    expect(viewTargetKey({ kind: 'session', projectId: 'p2', ref: { master: 'project' } })).toBe('master:p2');
    expect(viewTargetKey({ kind: 'session', projectId: 'p1', ref: { master: 'app' } })).toBe('master:app');
    expect(viewTargetKey({ kind: 'session', projectId: 'p9', ref: { master: 'app' } })).toBe('master:app');
    expect(viewTargetKey({ kind: 'session', projectId: 'p1', ref: { sessionId: 's1', master: 'project' } })).toBe('session:s1');
    expect(viewTargetKey({ kind: 'session', projectId: 'p1', ref: {} })).toBeNull();
    expect(ViewSpec.safeParse({ kind: 'session', projectId: 'p1', ref: { master: 'project' } }).success).toBe(true);
  });
});
