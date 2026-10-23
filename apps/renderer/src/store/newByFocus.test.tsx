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

describe('ticket 461 newTarget: ⌘T makes the kind of item that has focus', () => {
  it('terminal panel or drawer: a terminal; Browser panel: a Browser tab', () => {
    expect(newTarget({ ...base, rightPanel: { open: true, tab: 'terminal' } }, 'panel')).toBe('terminal');
    expect(newTarget({ ...base, rightPanel: { open: true, tab: 'browser' } }, 'panel')).toBe('browser');
    expect(newTarget({ ...base, drawer: { open: true, height: 200 } }, 'drawer')).toBe('terminal');
  });
  it('chat, sidebar, Files / Diff panel, a closed panel or nothing focused: a chat', () => {
    expect(newTarget(base, 'main')).toBe('chat');
    expect(newTarget({ ...base, rightPanel: { open: true, tab: 'terminal' } }, 'main')).toBe('chat');
    expect(newTarget({ ...base, rightPanel: { open: true, tab: 'files' } }, 'panel')).toBe('chat');
    expect(newTarget({ ...base, rightPanel: { open: true, tab: 'diff' } }, 'panel')).toBe('chat');
    expect(newTarget({ ...base, rightPanel: { open: false, tab: 'browser' } }, 'panel')).toBe('chat');
    expect(newTarget({ ...base, drawer: { open: false, height: 200 } }, 'drawer')).toBe('chat');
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
  it('focus in the composer (or the Files panel): the existing New chat draft, composer focused', () => {
    const a = setup({ open: true, tab: 'terminal' });
    cmdT(a.getByLabelText('Message'));
    expect(a.store.getState().terminals.p1 ?? []).toHaveLength(0);
    expect(pm().browser.newTab).not.toHaveBeenCalled();
    expect(a.client.calls.filter((c) => c.method === 'session.create')).toHaveLength(0);
    a.unmount();
    const b = setup({ open: true, tab: 'files' });
    cmdT(b.getByLabelText('xterm in panel'));
    expect(b.store.getState().terminals.p1 ?? []).toHaveLength(0);
    expect(pm().browser.newTab).not.toHaveBeenCalled();
  });
});
