import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession } from '../test/fixtures';
import { selectPanelOpen } from './selectors';
import type { IdxState } from './store';

const change = makeMessage({ id: 'm1', sessionId: 's1', role: 'system', parts: [{ type: 'files_changed', files: [{ path: 'a.ts', add: 1, del: 0 }], diff: true }] });
const at = (over: Record<string, unknown>) => ({
  activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) }, messages: {}, diffTarget: null, panelAsked: null,
  rightPanel: { open: true, tab: 'diff' }, ...over,
}) as unknown as IdxState;

describe('the changes side while a chat works', () => {
  it('stays closed with no file changes yet', () => { expect(selectPanelOpen(at({}))).toBe(false); });
  it('opens once the chat has changed files', () => { expect(selectPanelOpen(at({ messages: { s1: [change] } }))).toBe(true); });
  it('opens when the person asked for it for this chat, not for another', () => {
    expect(selectPanelOpen(at({ panelAsked: 's1' }))).toBe(true);
    expect(selectPanelOpen(at({ panelAsked: 's2' }))).toBe(false);
  });
  it('never holds other tabs or an idle chat', () => {
    expect(selectPanelOpen(at({ rightPanel: { open: true, tab: 'files' } }))).toBe(true);
    expect(selectPanelOpen(at({ sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) } }))).toBe(true);
    expect(selectPanelOpen(at({ rightPanel: { open: false, tab: 'diff' } }))).toBe(false);
  });
});
