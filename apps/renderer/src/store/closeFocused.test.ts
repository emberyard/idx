import { describe, expect, it } from 'vitest';
import { nextClose, paneOf } from './closeFocused';

const base = {
  windowKind: 'project' as const, view: 'chat' as const, rightPanel: { open: false, tab: 'files' as const }, drawer: { open: false, height: 200 },
  activeProjectId: 'p1' as string | null, activeSessionByProject: { p1: 's1' } as Record<string, string | null>, windowProjectIds: ['p1'],
  dedicatedProjectId: null as string | null,
};

describe('IDX-53 ⌘W focus chain', () => {
  it('the focused pane wins: a Browser / Terminal tab, Files / Diff = the panel, the drawer', () => {
    expect(nextClose({ ...base, rightPanel: { open: true, tab: 'browser' } }, 'panel')).toEqual({ do: 'panelTab', projectId: 'p1', tab: 'browser' });
    expect(nextClose({ ...base, rightPanel: { open: true, tab: 'terminal' } }, 'panel')).toEqual({ do: 'panelTab', projectId: 'p1', tab: 'terminal' });
    expect(nextClose({ ...base, rightPanel: { open: true, tab: 'diff' } }, 'panel')).toEqual({ do: 'panel', projectId: 'p1' });
    expect(nextClose({ ...base, drawer: { open: true, height: 200 } }, 'drawer')).toEqual({ do: 'drawer', projectId: 'p1' });
  });
  it('elsewhere: the chat, then the drawer, the panel, the project tab', () => {
    const all = { ...base, rightPanel: { open: true, tab: 'files' as const }, drawer: { open: true, height: 200 } };
    expect(nextClose(all, 'main').do).toBe('chat');
    expect(nextClose({ ...all, activeSessionByProject: { p1: null } }, 'main').do).toBe('drawer');
    expect(nextClose({ ...all, activeSessionByProject: { p1: null }, drawer: { open: false, height: 200 } }, 'main').do).toBe('panel');
    expect(nextClose({ ...base, activeSessionByProject: { p1: null } }, 'main')).toEqual({ do: 'project', projectId: 'p1', closeWindow: false });
  });
  it('Settings first; a pop-out window closes; a project window closes with its last tab; a main window stops at Home', () => {
    expect(nextClose({ ...base, view: 'settings' }, 'panel').do).toBe('settings');
    expect(nextClose({ ...base, windowKind: 'view' }, 'main').do).toBe('window');
    expect(nextClose({ ...base, dedicatedProjectId: 'p1', activeSessionByProject: { p1: null } }, 'main')).toEqual({ do: 'project', projectId: 'p1', closeWindow: true });
    expect(nextClose({ ...base, dedicatedProjectId: 'p1', windowProjectIds: ['p1', 'p2'], activeSessionByProject: { p1: null } }, 'main'))
      .toEqual({ do: 'project', projectId: 'p1', closeWindow: false });
    expect(nextClose({ ...base, activeProjectId: null, windowProjectIds: [] }, 'main').do).toBe('none');
    expect(nextClose({ ...base, activeProjectId: null, windowProjectIds: [], dedicatedProjectId: 'p1' }, 'main').do).toBe('window');
  });
  it('ticket 217: with chat columns on screen ⌘W closes the focused column, the last column closes the chat', () => {
    const cols = { columns: { p1: { slots: ['s1', 's2'], focus: 1 } }, columnFit: 2 };
    expect(nextClose({ ...base, ...cols, activeSessionByProject: { p1: 's2' } }, 'main')).toEqual({ do: 'column', projectId: 'p1', index: 1 });
    expect(nextClose({ ...base, ...cols, columnFit: 1 }, 'main').do).toBe('chat'); // columns do not fit now: one chat in front
    expect(nextClose({ ...base, columns: { p1: { slots: ['s1'], focus: 0 } }, columnFit: 2 }, 'main').do).toBe('chat');
  });
  it('paneOf reads the nearest data-close-pane (anything else is the main pane)', () => {
    document.body.innerHTML = '<aside data-close-pane="panel"><button id="a"></button></aside><div data-close-pane="drawer"><textarea id="b"></textarea></div><input id="c">';
    expect(paneOf(document.getElementById('a'))).toBe('panel');
    expect(paneOf(document.getElementById('b'))).toBe('drawer');
    expect(paneOf(document.getElementById('c'))).toBe('main');
    expect(paneOf(null)).toBe('main');
  });
});
