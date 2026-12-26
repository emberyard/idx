import { GROUPS } from '#config';
import { act, fireEvent } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { usePaneStore } from '../panes/paneStore';
import { dragOutProps } from '../sidebar/RowActions';
import { CHAT_DRAG_MIME } from '../store/columns';
import { makeProfile, makeProject, makeSession } from '../test/fixtures';
import { mockMatchMedia } from '../test/media';
import { renderWithIdx } from '../test/render';
import { installResizeObserver } from '../test/resizeObserver';
import { ChatColumns } from './ChatColumns';

/** ticket 1773: a sidebar chat row dragged over the chat area. A zone that is offered always does what it says. */
let ro: ReturnType<typeof installResizeObserver>;
beforeEach(() => { ro = installResizeObserver(); usePaneStore.setState({ byChat: {}, hidden: {} }); mockMatchMedia(() => true); });
afterEach(() => { ro.restore(); });

const one = () => ({
  boot: { status: 'ready' as const, error: null }, view: 'chat' as const,
  activeProjectId: 'p1', windowProjectIds: ['p1'], projects: { p1: makeProject({ id: 'p1' }) },
  profiles: [makeProfile({ id: 'personal', label: 'Personal' })],
  sessions: { a: makeSession({ id: 'a', projectId: 'p1', title: 'Chat A' }), b: makeSession({ id: 'b', projectId: 'p1', title: 'Chat B' }) },
  activeSessionByProject: { p1: 'a' },
});

/** The drag as the sidebar row starts it (its real dragstart handler), then the events the chat area sees. */
function drag(chat: string) {
  const data: Record<string, string> = {};
  const dataTransfer = {
    types: [] as string[], effectAllowed: '', dropEffect: '',
    setData: (t: string, v: string) => { data[t] = v; if (!dataTransfer.types.includes(t)) dataTransfer.types.push(t); },
    getData: (t: string) => data[t] ?? '',
  };
  const start = { dataTransfer, clientX: 0, clientY: 0, screenX: 0, screenY: 0, currentTarget: document.body } as never;
  dragOutProps('t', () => {}, chat).onDragStart(start);
  return dataTransfer;
}
const zone = () => document.querySelector('[data-testid="column-drop-hint"]') as HTMLElement;

describe('chat drop zone', () => {
  it('a different chat dropped on the area opens in a right column, and the zone says so', () => {
    const { store } = renderWithIdx(<ChatColumns />, { state: one() });
    ro.resizeAll(2000);
    const dataTransfer = drag('b');
    const box = document.querySelector('[data-chat-columns]') as HTMLElement;
    fireEvent.dragEnter(box, { dataTransfer });
    expect(zone().dataset.on).toBe('true');
    expect(zone().dataset.zone).toBe('open');
    expect(zone().textContent).toBe(GROUPS.copy.dropBeside.right);
    expect(fireEvent.dragOver(box, { dataTransfer })).toBe(false); // preventDefault: a drop is allowed
    act(() => { fireEvent.drop(box, { dataTransfer }); });
    expect(store.getState().columns.p1?.slots).toEqual(['a', 'b']);
    expect(store.getState().columns.p1?.focus).toBe(1);
    expect(zone().dataset.on).toBe('false');
  });

  it('the chat already in front gets the calm reason, takes no drop and changes nothing', () => {
    const { store } = renderWithIdx(<ChatColumns />, { state: one() });
    ro.resizeAll(2000);
    const dataTransfer = drag('a');
    const box = document.querySelector('[data-chat-columns]') as HTMLElement;
    fireEvent.dragEnter(box, { dataTransfer });
    expect(zone().dataset.zone).toBe('already');
    expect(zone().textContent).toBe(GROUPS.copy.alreadyOpen);
    expect(fireEvent.dragOver(box, { dataTransfer })).toBe(true); // not prevented: no drop allowed
    const before = store.getState().columns.p1;
    act(() => { fireEvent.drop(box, { dataTransfer }); });
    expect(store.getState().columns.p1).toEqual(before);
    expect(store.getState().activeSessionByProject.p1).toBe('a');
    expect(dataTransfer.types).toContain(CHAT_DRAG_MIME);
  });
});
