import { act, fireEvent } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject } from '../test/fixtures';
import { getPreloadMock as pm } from '../test/preloadMock';
import { renderWithIdx } from '../test/render';
import { newTarget } from './newByFocus';

const base = {
  view: 'chat' as const, activeProjectId: 'p1' as string | null,
  rightPanel: { open: false, tab: 'files' as const }, drawer: { open: false, height: 200 },
};

describe('ticket 461 / ticket 633 newTarget: ⌘T makes a new item in the focused area only', () => {
  // [pane, panel open, panel tab, expected]
  const table: Array<['panel' | 'drawer' | 'strip' | 'main', boolean, 'files' | 'diff' | 'browser' | 'terminal', string]> = [
    ['panel', true, 'terminal', 'terminal'],
    ['panel', true, 'browser', 'browser'],
    ['panel', false, 'browser', 'browser'], // the panel just closed with its last tab: the area keeps the key
    ['panel', false, 'terminal', 'terminal'],
    ['panel', true, 'files', 'none'], // Files / Diff have no tabs: never a chat from there
    ['panel', true, 'diff', 'none'],
    ['drawer', false, 'files', 'terminal'],
    ['drawer', true, 'browser', 'terminal'],
    ['main', true, 'terminal', 'chat'],
    ['main', true, 'browser', 'chat'],
    ['strip', true, 'browser', 'chat'],
  ];
  it.each(table)('%s (panel open %s, tab %s) -> %s', (pane, open, tab, want) => {
    expect(newTarget({ ...base, rightPanel: { open, tab }, drawer: { open: pane === 'drawer', height: 200 } }, pane)).toBe(want);
  });
  it('Projects page, Settings or no project: a chat', () => {
    expect(newTarget({ ...base, view: 'projects', rightPanel: { open: true, tab: 'terminal' } }, 'panel')).toBe('chat');
    expect(newTarget({ ...base, view: 'settings', drawer: { open: true, height: 200 } }, 'drawer')).toBe('chat');
    expect(newTarget({ ...base, activeProjectId: null, rightPanel: { open: true, tab: 'browser' } }, 'panel')).toBe('chat');
  });
});

function Harness() {
  useGlobalShortcuts();
  return (
    <div>
      <aside data-close-pane="panel"><textarea aria-label="xterm in panel" /></aside>
      <section data-close-pane="drawer"><textarea aria-label="xterm in drawer" /></section>
      <main><textarea aria-label="Message" /></main>
    </div>
  );
}

describe('ticket 461 ⌘T through the real key path (focus decides)', () => {
  const claude = makeProfile();
  const setup = (rightPanel: { open: boolean; tab: 'files' | 'browser' | 'terminal' | 'diff' }, drawerOpen = false) => {
    const client = createFakeHost({});
    const r = renderWithIdx(<Harness />, {
      client,
      state: {
        profiles: [claude], draft: { model: null, mode: 'ask', profileId: claude.id }, activeProjectId: 'p1', windowProjectIds: ['p1'],
        projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) }, rightPanel, drawer: { open: drawerOpen, height: 200 },
      },
    });
    return { ...r, client };
  };
  const cmdT = (el: Element) => { act(() => { (el as HTMLElement).focus(); }); fireEvent.keyDown(el, { key: 't', metaKey: true }); };

  it('focus in the Terminal panel: a new terminal tab, no chat, no Browser tab', async () => {
    const { getByLabelText, store, client } = setup({ open: true, tab: 'terminal' });
    cmdT(getByLabelText('xterm in panel'));
    expect(store.getState().terminals.p1).toHaveLength(1);
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    expect(client.calls.filter((c) => c.method === 'session.create')).toHaveLength(0);
    expect(store.getState().draft.surface).toBeUndefined();
  });
  it('focus in the terminal drawer: a new terminal tab', () => {
    const { getByLabelText, store } = setup({ open: false, tab: 'files' }, true);
    cmdT(getByLabelText('xterm in drawer'));
    expect(store.getState().terminals.p1).toHaveLength(1);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'terminal' });
  });
  it('focus in the Browser panel: a new Browser tab for this project', () => {
    const { getByLabelText, store } = setup({ open: true, tab: 'browser' });
    cmdT(getByLabelText('xterm in panel'));
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1');
    expect(store.getState().terminals.p1 ?? []).toHaveLength(0);
  });
  it('focus in the composer: the existing New chat draft; in the Files panel: nothing (no chat, no tab)', () => {
    const a = setup({ open: true, tab: 'terminal' });
    cmdT(a.getByLabelText('Message'));
    expect(a.store.getState().terminals.p1 ?? []).toHaveLength(0);
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    expect(a.client.calls.filter((c) => c.method === 'session.create')).toHaveLength(0);
    a.unmount();
    const b = setup({ open: true, tab: 'files' });
    const draftBefore = b.store.getState().draft;
    cmdT(b.getByLabelText('xterm in panel'));
    expect(b.store.getState().terminals.p1 ?? []).toHaveLength(0);
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    expect(b.store.getState().draft).toBe(draftBefore);
  });
  it('ticket 633: focus lost to <body> (the focused tab was closed): ⌘T still makes the item of the last focused area', () => {
    const { getByLabelText, store } = setup({ open: false, tab: 'browser' });
    const t = getByLabelText('xterm in panel');
    act(() => { (t as HTMLElement).focus(); (t as HTMLElement).blur(); });
    expect(document.activeElement).toBe(document.body);
    fireEvent.keyDown(document.body, { key: 't', metaKey: true });
    expect(pm().browser.newTab).toHaveBeenCalledWith('p1');
    expect(store.getState().terminals.p1 ?? []).toHaveLength(0);
  });
});

describe('ticket 633 ⌘W through the real key path: the focused area only', () => {
  const claude = makeProfile();
  it('Browser panel: the last tab takes the panel; the next ⌘W is "Nothing to close" and never closes the chat or the project', async () => {
    const { registerPanelCloser } = await import('./closeFocused');
    const { useToasts } = await import('../ui/Toast');
    const { FOCUS_KEYS } = await import('#config');
    let tabs = 2;
    const off = registerPanelCloser('browser', async () => { tabs -= 1; return tabs === 0 ? 'last' : 'closed'; });
    const r = renderWithIdx(<Harness />, {
      client: createFakeHost({}),
      state: {
        profiles: [claude], draft: { model: null, mode: 'ask', profileId: claude.id }, activeProjectId: 'p1', windowProjectIds: ['p1'],
        projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) }, rightPanel: { open: true, tab: 'browser' }, drawer: { open: false, height: 200 },
        activeSessionByProject: { p1: 's1' },
      },
    });
    const cmdW = (el: Element) => fireEvent.keyDown(el, { key: 'w', metaKey: true });
    const t = r.getByLabelText('xterm in panel');
    act(() => { (t as HTMLElement).focus(); });
    await act(async () => { cmdW(t); });
    expect(tabs).toBe(1);
    expect(r.store.getState().rightPanel.open).toBe(true);
    // The focused tab went: focus falls to <body>; the area keeps the key.
    act(() => { (t as HTMLElement).blur(); });
    await act(async () => { cmdW(document.body); });
    expect(tabs).toBe(0);
    expect(r.store.getState().rightPanel.open).toBe(false);
    expect(document.activeElement).not.toBe(r.getByLabelText('Message'));
    for (let i = 0; i < 2; i++) await act(async () => { cmdW(document.body); });
    expect(r.store.getState().activeSessionByProject.p1).toBe('s1');
    expect(r.store.getState().windowProjectIds).toEqual(['p1']);
    expect(useToasts.getState().items.some((x) => x.title === FOCUS_KEYS.nothingToClose)).toBe(true);
    off();
    r.unmount();
  });
});
