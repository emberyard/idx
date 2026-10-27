import { describe, expect, it } from 'vitest';
import { focusedArea, nextClose, notePane, paneOf } from './closeFocused';

const base = {
  windowKind: 'project' as const, view: 'chat' as const, rightPanel: { open: false, tab: 'files' as const }, drawer: { open: false, height: 200 },
  activeProjectId: 'p1' as string | null, activeSessionByProject: { p1: 's1' } as Record<string, string | null>, windowProjectIds: ['p1'],
  dedicatedProjectId: null as string | null,
};
const all = { ...base, rightPanel: { open: true, tab: 'files' as const }, drawer: { open: true, height: 200 } };
const empty = { activeSessionByProject: { p1: null } };

describe('ticket 633 ⌘W routing: the focused area only, never a fall-through', () => {
  it('panel: its Browser / Terminal tab, Files / Diff = the panel; a closed panel = nothing', () => {
    expect(nextClose({ ...base, rightPanel: { open: true, tab: 'browser' } }, 'panel')).toEqual({ do: 'panelTab', projectId: 'p1', tab: 'browser' });
    expect(nextClose({ ...base, rightPanel: { open: true, tab: 'terminal' } }, 'panel')).toEqual({ do: 'panelTab', projectId: 'p1', tab: 'terminal' });
    expect(nextClose({ ...base, rightPanel: { open: true, tab: 'diff' } }, 'panel')).toEqual({ do: 'panel', projectId: 'p1' });
    for (const tab of ['browser', 'terminal', 'files'] as const) {
      // The panel went with its last tab: the next ⌘W never reaches the chat, the drawer or the project.
      expect(nextClose({ ...all, rightPanel: { open: false, tab } }, 'panel')).toEqual({ do: 'none' });
      expect(nextClose({ ...all, ...empty, rightPanel: { open: false, tab } }, 'panel')).toEqual({ do: 'none' });
    }
  });
  it('drawer: hides it; a hidden drawer = nothing', () => {
    expect(nextClose({ ...base, drawer: { open: true, height: 200 } }, 'drawer')).toEqual({ do: 'drawer', projectId: 'p1' });
    expect(nextClose({ ...all, drawer: { open: false, height: 200 } }, 'drawer')).toEqual({ do: 'none' });
  });
  it('main: the chat in front, then nothing (never the drawer, the panel, the project tab or the window)', () => {
    expect(nextClose(all, 'main').do).toBe('chat');
    expect(nextClose({ ...all, ...empty }, 'main')).toEqual({ do: 'none' });
    expect(nextClose({ ...base, ...empty }, 'main')).toEqual({ do: 'none' });
    expect(nextClose({ ...base, ...empty, dedicatedProjectId: 'p1' }, 'main')).toEqual({ do: 'none' });
    expect(nextClose({ ...base, activeProjectId: null, windowProjectIds: [], dedicatedProjectId: 'p1' }, 'main')).toEqual({ do: 'none' });
    expect(nextClose({ ...all, activeProjectId: null }, 'main')).toEqual({ do: 'none' });
  });
  it('strip: the focused project tab (else the active one); a project window goes with its last tab; none left = nothing', () => {
    const two = { ...base, windowProjectIds: ['p1', 'p2'] };
    expect(nextClose(two, 'strip')).toEqual({ do: 'project', projectId: 'p1', closeWindow: false });
    expect(nextClose(two, 'strip', 'p2')).toEqual({ do: 'project', projectId: 'p2', closeWindow: false });
    expect(nextClose({ ...base, dedicatedProjectId: 'p1' }, 'strip')).toEqual({ do: 'project', projectId: 'p1', closeWindow: true });
    expect(nextClose({ ...base, activeProjectId: null, windowProjectIds: [] }, 'strip')).toEqual({ do: 'none' });
    expect(nextClose({ ...base, view: 'projects' }, 'strip').do).toBe('project'); // the strip is on the Projects page too
  });
  it('Settings goes back to the chat; the Projects page does nothing; a pop-out window closes', () => {
    expect(nextClose({ ...base, view: 'settings' }, 'panel').do).toBe('settings');
    expect(nextClose({ ...base, view: 'settings' }, 'strip').do).toBe('settings');
    expect(nextClose({ ...base, view: 'projects' }, 'main').do).toBe('none');
    expect(nextClose({ ...base, windowKind: 'view' }, 'main').do).toBe('window');
  });
  it('ticket 217: with chat columns on screen ⌘W closes the focused column, the last column closes the chat', () => {
    const cols = { columns: { p1: { slots: ['s1', 's2'], focus: 1 } }, columnFit: 2 };
    expect(nextClose({ ...base, ...cols, activeSessionByProject: { p1: 's2' } }, 'main')).toEqual({ do: 'column', projectId: 'p1', index: 1 });
    expect(nextClose({ ...base, ...cols, columnFit: 1 }, 'main').do).toBe('chat'); // columns do not fit now: one chat in front
    expect(nextClose({ ...base, columns: { p1: { slots: ['s1'], focus: 0 } }, columnFit: 2 }, 'main').do).toBe('chat');
  });
  it('paneOf reads the nearest data-close-pane (anything else is the main pane)', () => {
    document.body.innerHTML = '<aside data-close-pane="panel"><button id="a"></button></aside><div data-close-pane="drawer"><textarea id="b"></textarea></div>'
      + '<div data-close-pane="strip"><button id="d"></button></div><input id="c">';
    expect(paneOf(document.getElementById('a'))).toBe('panel');
    expect(paneOf(document.getElementById('b'))).toBe('drawer');
    expect(paneOf(document.getElementById('d'))).toBe('strip');
    expect(paneOf(document.getElementById('c'))).toBe('main');
    expect(paneOf(null)).toBe('main');
  });
  it('focusedArea: the focused element decides; focus on <body> keeps the last area', () => {
    document.body.innerHTML = '<aside data-close-pane="panel"><button id="a"></button></aside><input id="c">';
    notePane('panel');
    expect(focusedArea(document.body)).toBe('panel');
    expect(focusedArea(null)).toBe('panel');
    expect(focusedArea(document.getElementById('c'))).toBe('main');
    notePane('drawer');
    expect(focusedArea(document.body)).toBe('drawer');
    notePane('main');
  });
});
