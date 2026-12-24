import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { HISTORY } from '#config';
import type { Message, Part } from '../host/rpc';
import { ChatColumns } from '../app/ChatColumns';
import { Composer } from '../composer/Composer';
import { chatOptionsForProject, rememberChatOptions } from '../composer/chatOptionsPrefs';
import { withoutStrays } from '../store/hydrate';
import { applySessionEvent } from '../store/reduce';
import { draftMemory } from '../store/restoreMemory';
import { createIdxStore } from '../store/store';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { calmTurns, type CalmItem } from './calmTurns';
import { groupAgents } from './longChat';
import { buildTimeline } from './timeline';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));

/** ticket 1917: typed words stay where they were typed; the answer is never hidden. */
const row = (id: string, ts: number, more: Partial<Message> = {}): Message => makeMessage({ id, sessionId: 's1', role: 'assistant', parts: [], ts, ...more });
const state = {
  activeProjectId: 'p1',
  projects: { p1: makeProject({ id: 'p1', kind: 'repo' }) },
  activeSessionByProject: { p1: null },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }), s2: makeSession({ id: 's2', projectId: 'p1' }) },
  messages: { s1: [], s2: [] },
};
const box = () => screen.getByRole('textbox', { name: 'Message' });

describe('typed words stay', () => {
  it('the message box is not rebuilt when the new chat page becomes the chat; a parked failed send shows in it', async () => {
    const { user, store } = renderWithIdx(<ChatColumns />, { state });
    await user.type(box(), 'typed while it starts');
    const before = box();
    act(() => store.setState({ activeSessionByProject: { p1: 's2' }, draftBecame: { from: 'p1', to: 's2' } }));
    expect(box()).toBe(before);
    expect(box()).toHaveValue('typed while it starts');
    act(() => store.setState((s) => ({ composerDrafts: { ...s.composerDrafts, s2: 'the first message' } })));
    expect(box()).toHaveValue('the first message\ntyped while it starts');
  });

  it('the draft-became marker is used once: a later switch to that chat keeps both drafts', async () => {
    draftMemory.set('s1', { text: 'saved for s1', attachments: [] }, true);
    const { user, store } = renderWithIdx(<Composer />, { state });
    act(() => store.setState({ activeSessionByProject: { p1: 's1' }, draftBecame: { from: 'p1', to: 's1' } }));
    act(() => store.setState({ activeSessionByProject: { p1: null } }));
    await user.type(box(), 'for a new agent');
    act(() => store.setState({ activeSessionByProject: { p1: 's1' } }));
    expect(box()).not.toHaveValue('for a new agent');
    expect(draftMemory.get('p1')?.text).toBe('for a new agent');
  });

  it('each CLI remembers its own effort', () => {
    rememberChatOptions('p1', { effort: 'max' }, 'claude');
    rememberChatOptions('p1', { effort: 'high' }, 'codex');
    expect(chatOptionsForProject('p1', 'claude')?.effort).toBe('max');
    expect(chatOptionsForProject('p1', 'codex')?.effort).toBe('high');
    expect(chatOptionsForProject('p1', 'opencode')).toBeUndefined();
  });

  it('an update to a row older than the pages read is left to its page', () => {
    const s = { ...createIdxStore('w1').getState(), messages: { s1: [row('new', 100)] }, history: { s1: { hasMore: true, loadingOlder: false, cursor: { ts: 100, id: 'new' } } } };
    const event = (m: Message) => applySessionEvent(s, { sessionId: 's1', type: 'message', message: m });
    expect(event(row('old', 1))).toEqual({});
    expect(event(row('wait', 1, { queued: true })).messages?.s1).toHaveLength(2);
    const page = Array.from({ length: HISTORY.pageSize }, (_, i) => row(`m${i}`, 100 + i));
    expect(withoutStrays([row('old', 1)], page)).toEqual([]);
  });
});

const m = (id: string, role: Message['role'], parts: Part[], ts: number): Message => makeMessage({ id, sessionId: 's1', role, parts, ts });
const tool = (id: string, name: string, ts: number): Message[] => [m(`c${id}`, 'assistant', [{ type: 'tool_use', id, name, input: {} }], ts), m(`r${id}`, 'tool', [{ type: 'tool_result', id, output: 'ok', isError: false }], ts + 1)];
const done = (id: string, ts: number) => m(id, 'system', [{ type: 'worked', durationMs: 1000, toolCount: 1 }], ts);
const rows = (msgs: Message[]): CalmItem[] => calmTurns(groupAgents(buildTimeline(msgs, false)), { working: false });
const shown = (msgs: Message[]): string[] => rows(msgs).flatMap((r) => (r.kind === 'text' ? [r.text] : []));
const copied = (msgs: Message[]): string[] => buildTimeline(msgs, false).flatMap((i) => (i.kind === 'text' && i.answer ? [i.answer.markdown] : []));
const ask = m('u1', 'user', [textPart('look into it')], 1);
const report = `Findings. ${'detail '.repeat(120)}`.trim();

describe('the answer is never hidden', () => {
  it('a turn the agent starts on its own leaves the earlier answer in view', () => {
    const msgs = [ask, ...tool('1', 'Bash', 2), m('a1', 'assistant', [textPart(report)], 4), done('w1', 5), ...tool('2', 'Bash', 6), m('a2', 'assistant', [textPart('The build passed.')], 8), done('w2', 9)];
    expect(shown(msgs)).toEqual([report, 'The build passed.']);
    expect(rows(msgs).filter((r) => r.kind === 'turn-fold')).toHaveLength(2);
  });
  it('a to-do update after the report does not replace it', () => {
    const msgs = [ask, ...tool('1', 'Bash', 2), m('a1', 'assistant', [textPart('Short report.')], 4), ...tool('2', 'TodoWrite', 5), m('a2', 'assistant', [textPart('Done.')], 7), done('w1', 8)];
    expect(shown(msgs)).toEqual(['Short report.', 'Done.']);
    expect(copied(msgs)).toEqual(['Short report.\n\nDone.']);
  });
  it('a short closing line after a last step keeps the long report in view', () => {
    const msgs = [ask, m('a1', 'assistant', [textPart(report)], 2), ...tool('1', 'Bash', 3), m('a2', 'assistant', [textPart('Done.')], 5), done('w1', 6)];
    expect(shown(msgs)).toEqual([report, 'Done.']);
    expect(copied(msgs)).toEqual([`${report}\n\nDone.`]);
  });
});
