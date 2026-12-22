import { act, fireEvent, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it } from 'vitest';
import { useEffect, useRef, useState } from 'react';
import { PermissionCard } from '../chat/PermissionCard';
import { Composer } from '../composer/Composer';
import { BrowserView } from '../panel/BrowserView';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { Dialog } from '../ui/Dialog';
import { focusAsk, mayMoveFocus, moveFocus, resetFocusPolicyForTests } from '../ui/focusPolicy';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';
import { usePaneStore } from '../panes/paneStore';
import { EMPTY_LAYOUT, openPane } from '../panes/paneLayout';
import { useCloseGroupWhenEmpty } from '../panel/GroupSlot';
import { RightPanel } from '../panel/RightPanel';
import { createFakeHost } from '../test/fakeHost';
import { makeProfile, makeProject } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { registerPanelCloser } from './closeFocused';
import { runResync, sourceNames } from './resync';
import { useIdx } from './context';

beforeEach(() => { usePaneStore.setState({ byChat: {}, sizes: {} }); resetFocusPolicyForTests(); });

/** The message box as the composer treats it: it takes the caret on a new focus request. */
function Box() {
  const ref = useRef<HTMLTextAreaElement>(null);
  const nonce = useIdx((s) => s.composerFocus);
  useEffect(() => { if (nonce > 0) ref.current?.focus(); }, [nonce]);
  return <textarea ref={ref} aria-label="Message" />;
}

/** Like the Terminal pane with one tab: closing it updates its own list, so its group closes itself before the closer answers. */
function OneTerminal() {
  const [tabs, setTabs] = useState(1);
  useCloseGroupWhenEmpty(tabs);
  useEffect(() => registerPanelCloser('terminal', async () => { setTabs(0); await new Promise((r) => setTimeout(r, 0)); return 'last'; }), []);
  return tabs > 0 ? <textarea aria-label="terminal input" /> : null;
}

function Harness() {
  useGlobalShortcuts();
  return (
    <div>
      <aside data-close-pane="panel"><RightPanel views={{ terminal: <OneTerminal />, browser: <p>browser view</p> }} /></aside>
      <main><Box /></main>
    </div>
  );
}

describe('ticket 1882 part 1: ⌘W on the last terminal tab keeps the keyboard in the panel', () => {
  it('the group that closes itself does not send focus to the message box, and the next ⌘W never closes the chat', async () => {
    const claude = makeProfile();
    usePaneStore.getState().set('chat:s1', openPane(openPane(EMPTY_LAYOUT, 'browser', { cols: 1, rows: 1 }), 'terminal', { cols: 1, rows: 1 }));
    const r = renderWithIdx(<Harness />, {
      client: createFakeHost({}),
      state: {
        profiles: [claude], draft: { model: null, mode: 'ask', profileId: claude.id }, activeProjectId: 'p1', windowProjectIds: ['p1'],
        projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) }, rightPanel: { open: true, tab: 'terminal' }, drawer: { open: false, height: 200 },
        activeSessionByProject: { p1: 's1' },
      },
    });
    const t = r.getByLabelText('terminal input');
    act(() => { (t as HTMLElement).focus(); });
    await act(async () => { fireEvent.keyDown(t, { key: 'w', metaKey: true }); await new Promise((ok) => setTimeout(ok, 30)); });
    expect(r.queryByLabelText('terminal input')).toBeNull();
    expect(document.activeElement?.closest('[data-close-pane="panel"]')).not.toBeNull();
    await act(async () => { fireEvent.keyDown(document.activeElement!, { key: 'w', metaKey: true }); });
    expect(r.store.getState().activeSessionByProject.p1).toBe('s1');
    r.unmount();
  });
});

const chat = (status: 'idle' | 'working') => ({
  activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: [makeMessage({ sessionId: 's1', role: 'user', parts: [textPart('earlier')] })] },
});

describe('ticket 1882: typing in the message box is never interrupted, and the caret stays put', () => {
  const perm = makePermission({ id: 'perm1', sessionId: 's1', tool: 'Bash', input: { command: 'pnpm build' } });
  type Shown = { card?: boolean; browser?: boolean; dialog?: boolean };
  let show: (next: Shown) => void = () => {};
  function Screen() {
    const [{ card, browser, dialog }, set] = useState<Shown>({});
    show = set;
    return (
      <div>
        {card ? <PermissionCard permission={perm} active /> : null}
        {browser ? <BrowserView projectId="p1" /> : null}
        <Dialog open={!!dialog} onOpenChange={() => {}} title="A phone asks" unasked><button type="button">Yes</button></Dialog>
        <Composer />
      </div>
    );
  }
  const setup = async () => {
    const r = renderWithIdx(<Screen />, { client: createFakeHost({}), state: chat('working') });
    const box = r.getByRole('textbox', { name: 'Message' }) as HTMLTextAreaElement;
    await r.user.type(box, 'hello world');
    act(() => { box.setSelectionRange(5, 5); });
    const still = () => { expect(document.activeElement).toBe(box); expect([box.selectionStart, box.selectionEnd]).toEqual([5, 5]); };
    return { ...r, box, still };
  };

  it('a card arrives, the chat finishes, a panel opens, the host reconnects, a dialog opens by itself', async () => {
    const r = await setup();
    act(() => show({ card: true }));
    r.still();
    act(() => { r.store.setState({ sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) } }); });
    r.still();
    await act(async () => { show({ card: true, browser: true }); await new Promise((ok) => setTimeout(ok, 20)); });
    r.still();
    act(() => { r.store.setState({ connection: 'closed' }); });
    act(() => { r.store.setState({ connection: 'open' }); });
    // ticket 1876: the catch-up after a reconnect: everything on screen reads its host answers again.
    expect(sourceNames().length).toBeGreaterThan(0);
    await act(async () => { await runResync(); });
    r.still();
    await act(async () => { show({ card: true, browser: true, dialog: true }); await new Promise((ok) => setTimeout(ok, 20)); });
    r.still();
    r.unmount();
  });

  it('a message box that mounts later does not take the keyboard from a field being typed in', async () => {
    let mount: () => void = () => {};
    function Late() {
      const [on, set] = useState(false);
      mount = () => set(true);
      return <><input aria-label="other" />{on ? <Composer /> : null}</>;
    }
    const r = renderWithIdx(<Late />, { client: createFakeHost({}), state: chat('idle') });
    act(() => { r.store.setState({ composerFocus: 1 }); });
    const other = r.getByLabelText('other');
    await r.user.type(other, 'abc');
    act(() => mount());
    expect(document.activeElement).toBe(other);
    r.unmount();
  });
});

describe('ticket 1882: the one rule', () => {
  const page = () => { document.body.innerHTML = '<textarea id="t"></textarea><button id="b">b</button><input id="i">'; return { t: document.getElementById('t')!, b: document.getElementById('b')!, i: document.getElementById('i')! }; };

  it('unasked: never out of a text field, always from a button or nothing', () => {
    const { t, b, i } = page();
    t.focus();
    expect(moveFocus(i)).toBe(false);
    b.focus();
    expect(moveFocus(i)).toBe(true);
    document.body.innerHTML = '';
  });
  it('a shortcut from a text field lets what it opened take focus, until the person types again; editing keys and Enter in a message box do not', () => {
    const { t } = page();
    t.focus();
    fireEvent.keyDown(t, { key: 'j', metaKey: true });
    expect(mayMoveFocus()).toBe(true);
    fireEvent.keyDown(t, { key: 'x' });
    expect(mayMoveFocus()).toBe(false);
    for (const k of [{ key: 'v', metaKey: true }, { key: 'Enter' }, { key: 'a', ctrlKey: true }]) { fireEvent.keyDown(t, k); expect(mayMoveFocus()).toBe(false); }
    fireEvent.pointerDown(t);
    expect(mayMoveFocus()).toBe(false);
    document.body.innerHTML = '';
  });
  it('delayed: dropped once the person has pressed a key or clicked since asking', () => {
    const { t, b } = page();
    const a = focusAsk();
    expect(mayMoveFocus(a)).toBe(true);
    fireEvent.pointerDown(b);
    expect(mayMoveFocus(a)).toBe(false);
    const c = focusAsk();
    fireEvent.keyDown(t, { key: 'x' });
    expect(mayMoveFocus(c)).toBe(false);
    document.body.innerHTML = '';
  });
});

/** Like the Browser pane: closing a tab is told to main, and the tab leaves the page only when main's new state arrives. */
function SlowTabs() {
  const [tabs, setTabs] = useState(['one', 'two']);
  useEffect(() => registerPanelCloser('browser', async () => { setTimeout(() => setTabs(['one']), 120); return 'closed'; }), []);
  return <div data-pane="browser" role="tabpanel">{tabs.map((t) => <span key={t} data-browser-tab={t}><button type="button" role="tab" aria-selected={t === tabs.at(-1)}>{t}</button></span>)}</div>;
}

describe('ticket 1882 part 1: ⌘W on a Browser tab whose removal is slow', () => {
  it('focus goes to the tab that stays, never to the one that is leaving (which would drop it to the message box)', async () => {
    const claude = makeProfile();
    function H() { useGlobalShortcuts(); return <div><aside data-close-pane="panel"><SlowTabs /></aside><main><Box /></main></div>; }
    const r = renderWithIdx(<H />, {
      client: createFakeHost({}),
      state: {
        profiles: [claude], draft: { model: null, mode: 'ask', profileId: claude.id }, activeProjectId: 'p1', windowProjectIds: ['p1'],
        projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) }, rightPanel: { open: true, tab: 'browser' }, drawer: { open: false, height: 200 },
      },
    });
    const two = r.getByRole('tab', { name: 'two' });
    act(() => { two.focus(); });
    fireEvent.keyDown(two, { key: 'w', metaKey: true });
    await waitFor(() => expect(r.queryByRole('tab', { name: 'two' })).toBeNull());
    await act(async () => { await new Promise((ok) => setTimeout(ok, 200)); });
    expect(document.activeElement).toBe(r.getByRole('tab', { name: 'one' }));
    r.unmount();
  });
});
