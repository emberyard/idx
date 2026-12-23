import { describe, expect, it } from 'vitest';
import { DEFAULT_PREFS, FLIPPED_PREFS, SAFETY_KEYS, cautiousSafety, clearLegacySafety, mergePrefs, readLegacySafety, safetyPatch, rememberSurface, resolveSurface, sanitizePrefs, setProjectSurface, surfaceForProject, usePrefs } from './prefs';

it('updates and persists prefs', () => {
  expect(usePrefs.getState().chatWidth).toBe(DEFAULT_PREFS.chatWidth);
  usePrefs.getState().update({ chatWidth: 'wide' });
  expect(usePrefs.getState().chatWidth).toBe('wide');
  expect(JSON.parse(localStorage.getItem('idx.prefs') ?? '{}').chatWidth).toBe('wide');
});

describe('ticket 632: token line under answers', () => {
  it('is off for a new install and for stored prefs from an older build; only a stored true turns it on', () => {
    expect(DEFAULT_PREFS.showTurnUsage).toBe(false);
    expect(sanitizePrefs({}).showTurnUsage).toBe(false);
    expect(sanitizePrefs({ chatWidth: 'wide' }).showTurnUsage).toBe(false);
    expect(sanitizePrefs({ showTurnUsage: 'yes' }).showTurnUsage).toBe(false);
    expect(sanitizePrefs({ showTurnUsage: true }).showTurnUsage).toBe(true);
  });
});

describe('chat width (ticket 231)', () => {
  it('Auto is the default for a new install', () => {
    expect(DEFAULT_PREFS.chatWidth).toBe('auto');
    expect(sanitizePrefs({}).chatWidth).toBe('auto');
  });
  it('older values keep their meaning: normal becomes Auto, Narrow and Medium become Standard, wide and full stay', () => {
    expect(sanitizePrefs({ chatWidth: 'normal' }).chatWidth).toBe('auto');
    expect(sanitizePrefs({ chatWidth: 'wide' }).chatWidth).toBe('wide');
    expect(sanitizePrefs({ chatWidth: 'full' }).chatWidth).toBe('full');
    expect(sanitizePrefs({ chatWidth: 'medium' }).chatWidth).toBe('standard');
    expect(sanitizePrefs({ chatWidth: 'narrow' }).chatWidth).toBe('standard');
    expect(sanitizePrefs({ chatWidth: 'bogus' }).chatWidth).toBe('auto');
  });
  it('per-project and per-window picks are kept, migrated and filtered', () => {
    const p = sanitizePrefs({ chatWidthByProject: { a: 'normal', b: 'full', c: 'nope' }, chatWidthByWindow: { w1: 'narrow', w2: 7 } });
    expect(p.chatWidthByProject).toEqual({ a: 'auto', b: 'full' });
    expect(p.chatWidthByWindow).toEqual({ w1: 'standard' });
    expect(sanitizePrefs(null).chatWidthByProject).toEqual({});
  });
});

describe('open mode: Same as last time (IDX-293)', () => {
  const base = { chatSurface: 'last' as const, chatSurfaceByProject: {}, lastSurfaceByProject: {} };
  it('ticket 1893: a new install opens the message box', () => {
    expect(DEFAULT_PREFS.chatSurface).toBe('chat');
    expect(sanitizePrefs({}).chatSurface).toBe('chat');
  });
  it('migration: a stored Terminal stays; a stored Same as last time nobody picked becomes Chat (ticket 1893); a picked one stays', () => {
    expect(sanitizePrefs({ chatSurface: 'terminal' })).toMatchObject({ chatSurface: 'terminal', chatSurfaceChosen: true });
    expect(sanitizePrefs({ chatSurface: 'chat' }).chatSurface).toBe('chat');
    expect(sanitizePrefs({ chatSurface: 'chat', chatSurfaceChosen: true }).chatSurface).toBe('chat');
    expect(sanitizePrefs({ chatSurface: 'last' }).chatSurface).toBe('chat');
    expect(sanitizePrefs({ chatSurface: 'last', chatSurfaceChosen: true }).chatSurface).toBe('last');
    expect(sanitizePrefs({ chatSurface: 'bogus' }).chatSurface).toBe('chat');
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
    usePrefs.getState().update({ ...DEFAULT_PREFS, chatSurface: 'last', chatSurfaceChosen: true });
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

describe('cross-window prefs (IDX-386, audit S6)', () => {
  const stored = () => JSON.parse(localStorage.getItem('idx.prefs') ?? '{}');
  it('a stale window changing chat width does not undo another window\'s chat width pick for a different project', () => {
    localStorage.clear();
    usePrefs.setState({ ...DEFAULT_PREFS });
    localStorage.setItem('idx.prefs', JSON.stringify({ ...DEFAULT_PREFS, chatWidthByProject: { p1: 'wide' } }));
    usePrefs.getState().update({ chatWidth: 'full' });
    expect(stored().chatWidth).toBe('full');
    expect(stored().chatWidthByProject).toEqual({ p1: 'wide' });
  });
  it('map fields merge per key: both windows adding different projects keeps both', () => {
    localStorage.clear();
    usePrefs.setState({ ...DEFAULT_PREFS });
    localStorage.setItem('idx.prefs', JSON.stringify({ ...DEFAULT_PREFS, chatWidthByProject: { b: 'full' } }));
    usePrefs.getState().update({ chatWidthByProject: { a: 'standard' } });
    expect(stored().chatWidthByProject).toEqual({ a: 'standard', b: 'full' });
  });
  it('removing a key in this window removes only that key', () => {
    const base = { ...DEFAULT_PREFS, chatSurfaceByProject: { a: 'chat', b: 'terminal' } as const };
    const fresh = { ...base, chatSurfaceByProject: { a: 'chat', b: 'terminal', c: 'chat' } as const };
    const out = mergePrefs(base, { chatSurfaceByProject: { b: 'terminal' } }, fresh);
    expect(out.chatSurfaceByProject).toEqual({ b: 'terminal', c: 'chat' });
  });
  it('last writer wins only on the key both windows changed', () => {
    const base = { ...DEFAULT_PREFS, trustByProject: { a: 'balanced' } as const };
    const fresh = { ...base, trustByProject: { a: 'full' } as const };
    expect(mergePrefs(base, { trustByProject: { a: 'careful' } }, fresh).trustByProject).toEqual({ a: 'careful' });
  });
  it('a storage event from another window is taken, so the next write starts from it', () => {
    localStorage.clear();
    usePrefs.setState({ ...DEFAULT_PREFS });
    const next = { ...DEFAULT_PREFS, chatWidth: 'wide' };
    localStorage.setItem('idx.prefs', JSON.stringify(next));
    window.dispatchEvent(new StorageEvent('storage', { key: 'idx.prefs', newValue: JSON.stringify(next) }));
    expect(usePrefs.getState().chatWidth).toBe('wide');
  });
  it('a storage event never changes the safety prefs: only the host does (ticket 412)', () => {
    localStorage.clear();
    usePrefs.setState({ ...DEFAULT_PREFS, ...cautiousSafety() });
    const evil = { ...DEFAULT_PREFS, alwaysBypass: true, trustByProject: { p9: 'full' }, bypassConfirmed: { p9: true } };
    window.dispatchEvent(new StorageEvent('storage', { key: 'idx.prefs', newValue: JSON.stringify(evil) }));
    expect(usePrefs.getState()).toMatchObject({ alwaysBypass: false, trustByProject: {}, bypassConfirmed: {} });
  });
  it('safety prefs are never written to localStorage once the host holds them, and clearing site data loses nothing', () => {
    localStorage.clear();
    usePrefs.setState({ ...DEFAULT_PREFS, trustByProject: { p1: 'careful' } });
    clearLegacySafety();
    usePrefs.getState().update({ chatWidth: 'wide' });
    for (const k of SAFETY_KEYS) expect(stored()).not.toHaveProperty(k);
    expect(usePrefs.getState().trustByProject).toEqual({ p1: 'careful' }); // memory is the host's copy, not storage
  });
  it('before the import, an older build\'s stored safety values survive other writes so the import can read them', () => {
    localStorage.setItem('idx.prefs', JSON.stringify({ ...DEFAULT_PREFS, trustByProject: { p1: 'careful' }, alwaysBypass: true }));
    usePrefs.setState({ ...DEFAULT_PREFS, ...cautiousSafety() });
    usePrefs.getState().update({ chatWidth: 'wide' });
    expect(readLegacySafety()).toMatchObject({ trustByProject: { p1: 'careful' }, alwaysBypass: true });
  });
  it('a pref change is turned into a key-by-key host patch', () => {
    const before = { ...cautiousSafety(), trustByProject: { a: 'full', b: 'careful' } as const, bypassConfirmed: { a: true } as const };
    expect(safetyPatch(before, { trustByProject: { b: 'balanced', c: 'full' } })).toEqual({ trustByProject: { a: null, b: 'balanced', c: 'full' } });
    expect(safetyPatch(before, { bypassConfirmed: { b: true } })).toEqual({ bypassConfirmed: { a: false, b: true } });
    expect(safetyPatch(before, { alwaysBypass: false })).toBeNull();
    expect(safetyPatch(before, { alwaysBypass: true, defaultMode: 'plan' })).toEqual({ alwaysBypass: true, defaultMode: 'plan' });
  });
  it('the store starts at the most careful values until the host answers', () => {
    expect(cautiousSafety()).toEqual({ trustByProject: {}, bypassConfirmed: {}, alwaysBypass: false, alwaysBypassIntroduced: false, defaultMode: 'ask' });
  });
});

describe('retired sidebar and tab settings', () => {
  it('old saved values load without a crash and are dropped, so nothing carries them forward', () => {
    const old = sanitizePrefs({ showProjectTabs: false, projectTabsChosen: true, sidebarOrder: ['chats', 'thisProject', 'openProjects'], sidebarItems: { chats: false, openProjects: false, cliMark: true } });
    expect(old).not.toHaveProperty('showProjectTabs');
    expect(old).not.toHaveProperty('projectTabsChosen');
    expect(old).not.toHaveProperty('sidebarOrder');
    expect(old.sidebarItems).toEqual({ cliMark: true });
  });
});

describe('IDX-1593: copy on select defaults on', () => {
  it('terminalCopyOnSelect: never set reads On; an old stored false follows; a chosen Off stays Off', () => {
    const k = 'terminalCopyOnSelect' as const;
    expect(DEFAULT_PREFS[k]).toBe(true);
    expect(sanitizePrefs({}, 'prod')[k]).toBe(true);
    for (const flavor of ['prod', 'nightly', 'dev'] as const) {
      expect(sanitizePrefs({ ...DEFAULT_PREFS, [k]: false, prefsChosen: undefined }, flavor)[k]).toBe(true);
      expect(sanitizePrefs({ ...DEFAULT_PREFS, [k]: false, prefsChosen: [k] }, flavor)[k]).toBe(false);
    }
    usePrefs.getState().update({ [k]: false });
    expect(sanitizePrefs(usePrefs.getState(), 'prod')[k]).toBe(false);
    usePrefs.getState().update({ [k]: true });
  });
});

describe('ticket 1383: a flipped default reaches an existing install, a choice stays', () => {
  it('fresh prefs: shortcut hints are on', () => {
    expect(DEFAULT_PREFS.showShortcutHints).toBe(true);
    expect(sanitizePrefs({}).showShortcutHints).toBe(true);
    expect(FLIPPED_PREFS.showShortcutHints.was).toBe(false);
  });
  it('an older build stored every key: on Nightly and dev, which shipped the old default, its copy (false, no marker) follows the new default', () => {
    for (const flavor of ['nightly', 'dev'] as const) expect(sanitizePrefs({ ...DEFAULT_PREFS, showShortcutHints: false, prefsChosen: undefined }, flavor).showShortcutHints).toBe(true);
  });
  it('ticket 1385: on the stable app no release had the old default, so a stored Off (no marker) was a choice and stays off', () => {
    expect(sanitizePrefs({ ...DEFAULT_PREFS, showShortcutHints: false, prefsChosen: undefined }, 'prod').showShortcutHints).toBe(false);
    expect(sanitizePrefs({ ...DEFAULT_PREFS, showShortcutHints: false, prefsChosen: undefined }).showShortcutHints).toBe(false); // the test window is the stable app
  });
  it('a stored value that differs from the old default stays, with or without a marker', () => {
    expect(sanitizePrefs({ showShortcutHints: true }).showShortcutHints).toBe(true);
  });
  it('an Off the person set from this build on stays off, also after a reload', () => {
    localStorage.clear();
    usePrefs.setState({ ...DEFAULT_PREFS });
    usePrefs.getState().update({ showShortcutHints: false });
    expect(usePrefs.getState().showShortcutHints).toBe(false);
    expect(usePrefs.getState().prefsChosen).toEqual(['showShortcutHints']);
    const stored = JSON.parse(localStorage.getItem('idx.prefs') ?? '{}');
    expect(stored.prefsChosen).toEqual(['showShortcutHints']);
    expect(sanitizePrefs(stored).showShortcutHints).toBe(false);
  });
  it('a marker for an unknown key is dropped', () => {
    expect(sanitizePrefs({ prefsChosen: ['nope', 'showShortcutHints', 3] }).prefsChosen).toEqual(['showShortcutHints']);
  });
});
