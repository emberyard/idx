import { act } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { ChangesAutoOpen } from './ChangesAutoOpen';

const setOuter = (w: number) => Object.defineProperty(window, 'outerWidth', { configurable: true, value: w });
const base = { activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }), s2: makeSession({ id: 's2', projectId: 'p1' }) }, rightPanel: { open: false, tab: 'files' as const } };
const edit = makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'files_changed', diff: true, files: [{ path: '/p/a.ts', add: 2, del: 1 }] }] });
const talk = makeMessage({ id: 'a2', role: 'assistant', parts: [{ type: 'text', text: 'Hello' }] });

afterEach(() => { setOuter(1024); localStorage.clear(); });

describe('Changes opens by itself', () => {
  it('on a wide window, once the chat has file changes', () => {
    setOuter(2560);
    const { store } = renderWithIdx(<ChangesAutoOpen />, { state: { ...base, messages: { s1: [edit] } } });
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'diff' });
  });
  it('never for a chat with no file changes (no empty pane)', () => {
    setOuter(2560);
    const { store } = renderWithIdx(<ChangesAutoOpen />, { state: { ...base, messages: { s1: [talk] } } });
    expect(store.getState().rightPanel.open).toBe(false);
  });
  it('never on a window under 1920', () => {
    setOuter(1440);
    const { store } = renderWithIdx(<ChangesAutoOpen />, { state: { ...base, messages: { s1: [edit] } } });
    expect(store.getState().rightPanel.open).toBe(false);
  });
  it('does not reopen a panel the person closed for that chat', () => {
    setOuter(2560);
    const { store } = renderWithIdx(<ChangesAutoOpen />, { state: { ...base, messages: { s1: [edit] } } });
    act(() => store.setState({ rightPanel: { open: false, tab: 'diff' } }));
    expect(store.getState().rightPanel.open).toBe(false);
  });
  it('switching to a chat with no changes closes the panel (never carried over)', () => {
    setOuter(2560);
    const { store } = renderWithIdx(<ChangesAutoOpen />, { state: { ...base, messages: { s1: [edit], s2: [talk] } } });
    expect(store.getState().rightPanel.open).toBe(true);
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    expect(store.getState().rightPanel.open).toBe(false);
  });
  it('a chat that has not loaded yet is left alone, then the panel closes if it has no changes', () => {
    setOuter(2560);
    const { store } = renderWithIdx(<ChangesAutoOpen />, { state: { ...base, messages: { s1: [edit] } } });
    act(() => store.setState({ activeSessionByProject: { p1: 's2' } }));
    expect(store.getState().rightPanel.open).toBe(true);
    act(() => store.setState({ messages: { s1: [edit], s2: [talk] } }));
    expect(store.getState().rightPanel.open).toBe(false);
  });
  it('a panel the person opens on a chat with no changes stays until they switch chats', () => {
    setOuter(1440);
    const { store } = renderWithIdx(<ChangesAutoOpen />, { state: { ...base, messages: { s1: [talk], s2: [edit] } } });
    act(() => store.setState({ rightPanel: { open: true, tab: 'diff' } }));
    expect(store.getState().rightPanel.open).toBe(true);
  });
  it('switching to a chat with changes keeps it open, and closing it there is remembered across a restart', () => {
    setOuter(2560);
    const state = { ...base, messages: { s1: [edit], s2: [edit] } };
    const first = renderWithIdx(<ChangesAutoOpen />, { state });
    act(() => first.store.setState({ activeSessionByProject: { p1: 's2' } }));
    expect(first.store.getState().rightPanel.open).toBe(true);
    act(() => first.store.setState({ rightPanel: { open: false, tab: 'diff' } }));
    expect(first.store.getState().rightPanel.open).toBe(false);
    first.unmount();
    const again = renderWithIdx(<ChangesAutoOpen />, { state: { ...state, activeSessionByProject: { p1: 's2' }, rightPanel: { open: false, tab: 'diff' as const } } });
    expect(again.store.getState().rightPanel.open).toBe(false);
  });
});
