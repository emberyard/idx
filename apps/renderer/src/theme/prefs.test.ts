import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, rememberSurface, resolveSurface, sanitizePrefs, setProjectSurface, surfaceForProject, usePrefs } from './prefs';

it('updates and persists prefs', () => {
  expect(usePrefs.getState().chatWidth).toBe(DEFAULT_PREFS.chatWidth);
  usePrefs.getState().update({ chatWidth: 'wide' });
  expect(usePrefs.getState().chatWidth).toBe('wide');
  expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').chatWidth).toBe('wide');
});

describe('chat width (ticket 231)', () => {
  it('Auto is the default for a new install', () => {
    expect(DEFAULT_PREFS.chatWidth).toBe('auto');
    expect(sanitizePrefs({}).chatWidth).toBe('auto');
  });
  it('older values keep their meaning: normal becomes Auto, wide and full stay', () => {
    expect(sanitizePrefs({ chatWidth: 'normal' }).chatWidth).toBe('auto');
    expect(sanitizePrefs({ chatWidth: 'wide' }).chatWidth).toBe('wide');
    expect(sanitizePrefs({ chatWidth: 'full' }).chatWidth).toBe('full');
    expect(sanitizePrefs({ chatWidth: 'medium' }).chatWidth).toBe('medium');
    expect(sanitizePrefs({ chatWidth: 'narrow' }).chatWidth).toBe('narrow');
    expect(sanitizePrefs({ chatWidth: 'bogus' }).chatWidth).toBe('auto');
  });
  it('per-project and per-window picks are kept, migrated and filtered', () => {
    const p = sanitizePrefs({ chatWidthByProject: { a: 'normal', b: 'full', c: 'nope' }, chatWidthByWindow: { w1: 'narrow', w2: 7 } });
    expect(p.chatWidthByProject).toEqual({ a: 'auto', b: 'full' });
    expect(p.chatWidthByWindow).toEqual({ w1: 'narrow' });
    expect(sanitizePrefs(null).chatWidthByProject).toEqual({});
  });
});

describe('open mode: Same as last time (IDX-293)', () => {
  const base = { chatSurface: 'last' as const, chatSurfaceByProject: {}, lastSurfaceByProject: {} };
  it('is the default for a new install', () => {
    expect(DEFAULT_PREFS.chatSurface).toBe('last');
    expect(sanitizePrefs({}).chatSurface).toBe('last');
  });
  it('migration: a stored Terminal stays; a stored Chat nobody picked becomes Same as last time; a picked Chat stays', () => {
    expect(sanitizePrefs({ chatSurface: 'terminal' })).toMatchObject({ chatSurface: 'terminal', chatSurfaceChosen: true });
    expect(sanitizePrefs({ chatSurface: 'chat' }).chatSurface).toBe('last');
    expect(sanitizePrefs({ chatSurface: 'chat', chatSurfaceChosen: true }).chatSurface).toBe('chat');
    expect(sanitizePrefs({ chatSurface: 'last' }).chatSurface).toBe('last');
    expect(sanitizePrefs({ chatSurface: 'bogus' }).chatSurface).toBe('last');
  });
  it('migration keeps per-project rules and memory, drops junk', () => {
    const p = sanitizePrefs({ chatSurfaceByProject: { a: 'terminal', b: 'chat', c: 'last', d: 'x' }, lastSurfaceByProject: { a: 'terminal', b: 'last', c: 3 } });
    expect(p.chatSurfaceByProject).toEqual({ a: 'terminal', b: 'chat', c: 'last' });
    expect(p.lastSurfaceByProject).toEqual({ a: 'terminal' });
  });
  it('a project with no history falls back to Chat', () => {
    expect(resolveSurface(base, 'p1')).toEqual({ surface: 'chat', source: 'fallback' });
    expect(resolveSurface(base, null)).toEqual({ surface: 'chat', source: 'fallback' });
  });
  it('remembers the last surface per project, independently', () => {
    const p = { ...base, lastSurfaceByProject: { p1: 'terminal' as const, p2: 'chat' as const } };
    expect(resolveSurface(p, 'p1')).toEqual({ surface: 'terminal', source: 'last' });
    expect(resolveSurface(p, 'p2')).toEqual({ surface: 'chat', source: 'last' });
    expect(resolveSurface(p, 'p3')).toMatchObject({ surface: 'chat', source: 'fallback' });
  });
  it('precedence: the project rule beats Same as last time, which beats nothing; Settings fixed applies when the project has no rule', () => {
    const last = { p1: 'terminal' as const };
    expect(resolveSurface({ chatSurface: 'last', chatSurfaceByProject: { p1: 'chat' }, lastSurfaceByProject: last }, 'p1')).toEqual({ surface: 'chat', source: 'project' });
    expect(resolveSurface({ chatSurface: 'chat', chatSurfaceByProject: { p1: 'last' }, lastSurfaceByProject: last }, 'p1')).toEqual({ surface: 'terminal', source: 'last' });
    expect(resolveSurface({ chatSurface: 'chat', chatSurfaceByProject: {}, lastSurfaceByProject: last }, 'p1')).toEqual({ surface: 'chat', source: 'setting' });
    expect(resolveSurface({ chatSurface: 'terminal', chatSurfaceByProject: {}, lastSurfaceByProject: { p1: 'chat' } }, 'p1')).toEqual({ surface: 'terminal', source: 'setting' });
  });
  it('rememberSurface and setProjectSurface persist to storage and survive a reload', () => {
    usePrefs.getState().update({ ...DEFAULT_PREFS });
    rememberSurface('p9', 'terminal');
    expect(surfaceForProject('p9')).toBe('terminal');
    setProjectSurface('p8', 'last');
    const saved = JSON.parse(localStorage.getItem('idx.prefs') ?? '{}');
    const reloaded = sanitizePrefs(saved);
    expect(reloaded.lastSurfaceByProject).toEqual({ p9: 'terminal' });
    expect(reloaded.chatSurfaceByProject).toEqual({ p8: 'last' });
    expect(reloaded.chatSurface).toBe('last');
    setProjectSurface('p8', null);
    expect(usePrefs.getState().chatSurfaceByProject).toEqual({});
    usePrefs.getState().update({ ...DEFAULT_PREFS });
  });
});
