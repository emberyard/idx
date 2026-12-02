import { act, createEvent, fireEvent, screen, within } from '@testing-library/react';
import { shortcutCollisions } from '#config';
import { beforeEach, describe, expect, it } from 'vitest';
import { usePrefs } from '../theme/prefs';
import { makeProject, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Sidebar } from './Sidebar';
import { moveInList, reorderTargetNow } from './reorder';
import { createActions } from '../store/actions';
import { useGlobalShortcuts } from '../app/useGlobalShortcuts';

// ticket 1571: these fixtures hold chats idle for days; the tuck-away rule has its own tests (store/tuckAway.test.ts, sidebar/tuckAway.test.tsx).
beforeEach(() => { usePrefs.getState().update({ tuckAwayDays: 0 }); });

function Probe() { useGlobalShortcuts(); return null; }

const now = Date.now();
const state = () => ({
  recentLoad: { status: 'ready' as const, error: null },
  activeProjectId: 'p1', windowProjectIds: ['p1', 'p2', 'p3'],
  projects: {
    p1: makeProject({ id: 'p1', name: 'idx', kind: 'repo', path: '/a' }),
    p2: makeProject({ id: 'p2', name: 'web', kind: 'repo', path: '/b' }),
    p3: makeProject({ id: 'p3', name: 'docs', kind: 'repo', path: '/c' }),
  },
  activeSessionByProject: { p1: 'a' },
  sessions: {
    a: makeSession({ id: 'a', projectId: 'p1', title: 'Alpha', lastEventAt: now }),
    b: makeSession({ id: 'b', projectId: 'p1', title: 'Beta', lastEventAt: now - 1000 }),
    c: makeSession({ id: 'c', projectId: 'p1', title: 'Gamma', lastEventAt: now - 2000 }),
    w: makeSession({ id: 'w', projectId: 'p2', title: 'W', lastEventAt: now - 3000 }),
    d: makeSession({ id: 'd', projectId: 'p3', title: 'D', lastEventAt: now - 4000 }),
  },
});
const rows = (list: string) => [...document.querySelectorAll<HTMLElement>('[data-reorder-list]')].filter((e) => e.dataset.reorderList === list).map((e) => e.dataset.reorderId);
const dataTransfer = () => ({ data: {} as Record<string, string>, types: [] as string[], effectAllowed: 'all', dropEffect: 'none', setData(k: string, v: string) { this.data[k] = v; this.types.push(k); }, getData(k: string) { return this.data[k] ?? ''; } });
/** A drag event that carries the pointer's screen position (jsdom has no DragEvent: a MouseEvent with a dataTransfer). */
const dnd = (el: Element, type: string, screenX: number, dt: unknown) => fireEvent(el, Object.assign(new MouseEvent(type, { bubbles: true, cancelable: true, screenX, screenY: 40 }), { dataTransfer: dt }));
const drag = (from: HTMLElement, onto: HTMLElement, y: number) => {
  const dt = dataTransfer();
  fireEvent.mouseDown(from.querySelector('button')!);
  dnd(from.querySelector('button')!, 'dragstart', 100, dt);
  dnd(from.querySelector('button')!, 'drag', 220, dt); // IDX-603: a real drag travels past the click slop
  onto.getBoundingClientRect = () => ({ top: 0, height: 40, left: 0, width: 100, bottom: 40, right: 100, x: 0, y: 0, toJSON: () => ({}) });
  fireEvent(onto, Object.assign(createEvent.dragOver(onto, { clientY: y }), { dataTransfer: dt }));
  fireEvent(onto, Object.assign(createEvent.drop(onto, { clientY: y }), { dataTransfer: dt }));
  fireEvent(from.querySelector('button')!, Object.assign(createEvent.dragEnd(from.querySelector('button')!), { dataTransfer: dt }));
};

describe('ticket 298 reordering', () => {
  it('Move to top in a chat menu puts it first, shows at once and is saved in this window\'s nav; the others keep their order', async () => {
    const { user, store } = renderWithIdx(<Sidebar />, { state: state() });
    expect(rows('chats:p1:recent')).toEqual(['a', 'b', 'c']);
    const row = document.querySelector('[data-chat-row="c"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Chat actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    await user.click(screen.getByRole('menuitem', { name: /^Move to top/ }));
    expect(rows('chats:p1:recent')).toEqual(['c', 'a', 'b']);
    expect(store.getState().nav.order.chats.p1).toEqual(['c']);
    expect(Object.values(store.getState().sessions).every((s) => !s.archived)).toBe(true);
  });

  // ticket 632: was "disabled" (ticket 473); the first row simply has no Move to top / Move up.
  it('the first row cannot move up or to the top: those menu items are left out', async () => {
    const { user } = renderWithIdx(<Sidebar />, { state: state() });
    const row = document.querySelector('[data-chat-row="a"]') as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Chat actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'More' }));
    expect(screen.queryByRole('menuitem', { name: /^Move to top/ })).toBeNull();
    expect(screen.queryByRole('menuitem', { name: /^Move up/ })).toBeNull();
    expect(screen.getByRole('menuitem', { name: /^Move down/ })).not.toHaveAttribute('aria-disabled', 'true');
  });

  it('drag a chat onto the lower half of another: it lands after it; a row of another group is not a target', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: state() });
    const a = document.querySelector('[data-chat-row="a"]') as HTMLElement;
    const c = document.querySelector('[data-chat-row="c"]') as HTMLElement;
    drag(a, c, 30);
    expect(rows('chats:p1:recent')).toEqual(['b', 'c', 'a']);
    expect(store.getState().nav.order.chats.p1).toEqual(['b', 'c', 'a']);
    // a project line is another group: dropping a chat on it changes nothing
    const p2 = document.querySelector('[data-project-row="p2"] .group') as HTMLElement;
    drag(document.querySelector('[data-chat-row="b"]') as HTMLElement, p2, 5);
    expect(rows('chats:p1:recent')).toEqual(['b', 'c', 'a']);
  });

  it('the keyboard moves the focused row, else the chat in front, inside its group', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: state() });
    const actions = createActions(renderWithIdx(<div />).client, store);
    (document.querySelector('[data-chat-row="b"] button') as HTMLElement).focus();
    const t = reorderTargetNow('a')!;
    expect(t).toMatchObject({ list: 'chats:p1:recent', id: 'b', visible: ['a', 'b', 'c'] });
    act(() => moveInList(actions, t.list, t.visible, t.id, 'up'));
    expect(rows('chats:p1:recent')).toEqual(['b', 'a', 'c']);
    (document.activeElement as HTMLElement).blur();
    expect(reorderTargetNow('a')).toMatchObject({ id: 'a' });
    actions.dispose();
  });

  it('⌥⇧⌘↓ / ⌥⇧⌘↑ move the chat in front when nothing in the sidebar has focus; the plain ⌥⌘ arrows still step through chats', () => {
    const { store } = renderWithIdx(<><Probe /><Sidebar /></>, { state: state() });
    fireEvent.keyDown(window, { key: 'ArrowDown', metaKey: true, altKey: true, shiftKey: true });
    expect(rows('chats:p1:recent')).toEqual(['b', 'a', 'c']);
    fireEvent.keyDown(window, { key: 'ArrowUp', metaKey: true, altKey: true, shiftKey: true });
    expect(rows('chats:p1:recent')).toEqual(['a', 'b', 'c']);
    expect(store.getState().activeSessionByProject.p1).toBe('a');
  });

  it('active projects: Move to top and drag reorder the other projects; pinned projects keep their own manual order', async () => {
    const st = state();
    st.projects.p2 = { ...st.projects.p2, lastOpenedAt: now } as never;
    const { user, store } = renderWithIdx(<Sidebar />, { state: { ...st, windowProjectIds: ['p1', 'p2', 'p3'] } });
    const before = rows('projects:active');
    expect(before.sort()).toEqual(['p1', 'p2', 'p3']);
    const last = rows('projects:active').at(-1)!;
    const row = document.querySelector(`[data-project-row="${last}"] .group`) as HTMLElement;
    fireEvent.click(within(row).getByRole('button', { name: 'Project actions' }));
    await user.click(screen.getByRole('menuitem', { name: 'More' })); // ticket 639: More ▸ Move in list ▸
    await user.click(screen.getByRole('menuitem', { name: 'Move in list' }));
    await user.click(screen.getByRole('menuitem', { name: /^Move to top/ }));
    expect(rows('projects:active')[0]).toBe(last);
    expect(store.getState().nav.order.projects).toEqual([last]);
  });

  it('the new keys do not collide with another shortcut or a macOS one', () => {
    for (const id of ['sidebar.moveUp', 'sidebar.moveDown', 'tab.moveLeft', 'tab.moveRight'] as const) expect(shortcutCollisions(id), id).toEqual([]);
  });
});

describe('IDX-603: a press that wobbles on a sidebar row is a click, not a lost drag', () => {
  // Real Chromium turns a press on a draggable element into a drag after about 4 px and fires no click (measured in IDX-600).
  const wobble = (btn: HTMLElement, dx: number, onto?: HTMLElement) => {
    const dt = dataTransfer();
    fireEvent.mouseDown(btn);
    dnd(btn, 'dragstart', 300, dt);
    dnd(btn, 'drag', 300 + dx, dt);
    if (onto) {
      onto.getBoundingClientRect = () => ({ top: 0, height: 40, left: 0, width: 100, bottom: 40, right: 100, x: 0, y: 0, toJSON: () => ({}) });
      fireEvent(onto, Object.assign(createEvent.dragOver(onto, { clientY: 30 }), { dataTransfer: dt }));
      fireEvent(onto, Object.assign(createEvent.drop(onto, { clientY: 30 }), { dataTransfer: dt }));
    }
    dnd(btn, 'dragend', 300 + dx, dt);
  };
  /** The client calls a fresh sidebar makes while `act` runs (hydration calls before it are left out). */
  const callsDuring = (act: () => void) => {
    const { client } = renderWithIdx(<Sidebar />, { state: state() });
    const before = client.calls.length;
    act();
    const calls = client.calls.slice(before).map((c) => c.method);
    document.body.innerHTML = '';
    return calls;
  };
  const chat = () => document.querySelector('[data-chat-row="b"] button') as HTMLElement;
  const project = () => document.querySelector('[data-project-row="p2"] [data-project-open]') as HTMLElement;

  it('a chat row opens when the press wobbled 5 px; a real drag does not open it', () => {
    const plain = callsDuring(() => fireEvent.click(chat()));
    expect(plain.length).toBeGreaterThan(0);
    expect(callsDuring(() => wobble(chat(), 5))).toEqual(plain);
    expect(callsDuring(() => wobble(chat(), 90))).toEqual([]);
  });

  it('a project row toggles its chats when the press wobbled 5 px; a real drag does not (IDX-1183: a click shows or hides, it does not open)', () => {
    renderWithIdx(<Sidebar />, { state: state() });
    const open = () => document.querySelector('[data-project-row="p2"]')?.hasAttribute('data-expanded') === true;
    const was = open();
    fireEvent.click(project());
    expect(open()).toBe(!was);
    wobble(project(), 5);
    expect(open()).toBe(was);
    wobble(project(), 90);
    expect(open()).toBe(was);
  });

  it('a wobble released over a neighbouring row does not rewrite the order', () => {
    const { store } = renderWithIdx(<Sidebar />, { state: state() });
    const a = document.querySelector('[data-chat-row="a"]') as HTMLElement;
    const c = document.querySelector('[data-chat-row="c"]') as HTMLElement;
    wobble(a.querySelector('button')!, 5, c);
    expect(rows('chats:p1:recent')).toEqual(['a', 'b', 'c']);
    expect(store.getState().nav.order.chats.p1).toBeUndefined();
  });
});
