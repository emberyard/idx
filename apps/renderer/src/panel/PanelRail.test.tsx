import { describe, expect, it } from 'vitest';
import { createIdxStore } from '../store/store';
import type { Message } from '../host/rpc';
import { selectPanelFolded } from './PanelRail';

// ticket 926: an open panel on a Diff with nothing for this chat folds to a rail; it opens out once the chat has a change.
const base = (messages: Message[], extra: Record<string, unknown> = {}) => {
  const store = createIdxStore('w1');
  store.setState({ activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, rightPanel: { open: true, tab: 'diff' }, messages: { s1: messages }, ...extra });
  return store.getState();
};
const change: Message = { id: 't1', sessionId: 's1', role: 'system', parts: [{ type: 'files_changed', diff: true, files: [{ path: 'a.ts', add: 1, del: 0 }] }], ts: 1 } as Message;

describe('ticket 926 selectPanelFolded', () => {
  it('folds an empty Diff, not one with changes', () => {
    expect(selectPanelFolded(base([]))).toBe(true);
    expect(selectPanelFolded(base([change]))).toBe(false);
  });
  it('never folds another tab, a closed or maximized panel, Settings, or a diff someone asked for', () => {
    expect(selectPanelFolded(base([], { rightPanel: { open: true, tab: 'files' } }))).toBe(false);
    expect(selectPanelFolded(base([], { rightPanel: { open: false, tab: 'diff' } }))).toBe(false);
    expect(selectPanelFolded(base([], { panelMaximized: true }))).toBe(false);
    expect(selectPanelFolded(base([], { view: 'settings' }))).toBe(false);
    expect(selectPanelFolded(base([], { diffTarget: { sessionId: 's1', messageId: 't1' } }))).toBe(false);
  });
});
