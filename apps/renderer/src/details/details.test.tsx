import { DETAILS, shortcutCollisions } from '#config';
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { Transcript } from '../chat/Transcript';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { DetailsView } from './DetailsView';
import { detailsMemory, resetDetailsMemoryForTests } from './detailsMemory';
import { parseItemRef } from './itemRef';
import { firstLine } from './agentFacts';
import { WorkTab } from '../info/WorkTab';
import { useWorkOpen } from '../agentruns/agentsMemory';

const ref = (id: string) => ({ kind: 'agent' as const, id });
const A = ref('toolu_A');
const B = ref('toolu_B');

describe('ticket 257: the per-chat Details store (references only)', () => {
  // ticket 1338 item 4: every open is a tab; opening one already open brings it to the front, never a second tab.
  it('each open adds a tab at the end and brings it to the front; opening one already open only brings it to the front', () => {
    detailsMemory.open('c1', A);
    expect(detailsMemory.get('c1')).toMatchObject({ tabs: [A], active: A });
    detailsMemory.open('c1', B);
    expect(detailsMemory.tabs('c1')).toEqual([A, B]);
    expect(detailsMemory.get('c1').active).toEqual(B);
    detailsMemory.open('c1', A);
    expect(detailsMemory.tabs('c1')).toEqual([A, B]);
    expect(detailsMemory.get('c1').active).toEqual(A);
  });
  it('closing the active tab activates its neighbour; closing the last leaves nothing open', () => {
    detailsMemory.open('c1', A); detailsMemory.open('c1', B);
    detailsMemory.close('c1', B);
    expect(detailsMemory.get('c1').active).toEqual(A);
    detailsMemory.close('c1', A);
    expect(detailsMemory.tabs('c1')).toEqual([]);
    expect(detailsMemory.get('c1').active).toBeNull();
  });
  it('comes back after a restart (storage), per chat, and bad stored data is ignored; an entry from before tabs reads as tabs', () => {
    detailsMemory.open('c1', A); detailsMemory.open('c1', B); detailsMemory.open('c1', A);
    detailsMemory.flush();
    resetDetailsMemoryForTests();
    expect(detailsMemory.get('c1')).toMatchObject({ tabs: [A, B], active: A });
    expect(detailsMemory.get('c2').active).toBeNull();
    localStorage.setItem(`${DETAILS.keyPrefix}c3`, JSON.stringify({ v: { tabs: [{ kind: 'nope', id: 'x' }, 7], active: A }, at: Date.now() }));
    expect(detailsMemory.get('c3')).toMatchObject({ tabs: [], active: null });
    localStorage.setItem(`${DETAILS.keyPrefix}c4`, JSON.stringify({ v: { pinned: [A], preview: B, active: B }, at: Date.now() }));
    expect(detailsMemory.get('c4')).toMatchObject({ tabs: [A, B], active: B });
    expect(parseItemRef({ kind: 'agent', id: 'x'.repeat(DETAILS.itemIdMaxChars) })).toBeNull();
  });
  it('forget drops a chat\'s items', () => {
    detailsMemory.open('c1', A);
    detailsMemory.forget('c1');
    detailsMemory.flush();
    expect(localStorage.getItem(`${DETAILS.keyPrefix}c1`)).toBeNull();
    expect(detailsMemory.tabs('c1')).toEqual([]);
  });
});

describe('ticket 259: where Details goes', () => {
  it('the keys are bare, so no chord collides', () => {
    for (const id of ['details.open', 'details.next', 'details.prev', 'details.closeItem', 'details.dismiss'] as const) expect(shortcutCollisions(id)).toEqual([]);
  });
});

describe('ticket 258: first line of a report', () => {
  it('skips markdown marks and table rules', () => {
    expect(firstLine('\n## Callers (14)\n\n| a | b |\n| --- | --- |')).toBe('Callers (14)');
    expect(firstLine('   ')).toBeNull();
  });
});

const agentUse = (id: string, desc: string): Part => ({ type: 'tool_use', id, name: 'Agent', input: { description: desc, subagent_type: 'Explore', prompt: `Prompt for ${desc}` } });
const turn = (steps = 1, working = false): Message[] => [
  makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }),
  makeMessage({ id: 'a1', role: 'assistant', parts: [agentUse('toolu_A', 'Map callers'), agentUse('toolu_B', 'Review tests')], ts: 2 }),
  ...Array.from({ length: steps }, (_, i) => makeMessage({ id: `sub${i}`, role: 'assistant', parentToolUseId: 'toolu_A', parts: [{ type: 'tool_use', id: `toolu_S${i}`, name: 'Bash', input: { command: `step ${i}` } }], ts: 3 + i })),
  ...(working ? [] : [makeMessage({ id: 'tool:toolu_A', role: 'tool', parts: [{ type: 'tool_result', id: 'toolu_A', output: '## Found 14 callers\n\nDetails.', isError: false }], ts: 20 })]),
];
const state = (messages: Message[], extra: Record<string, unknown> = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle', providerSessionId: 'prov' }) },
  messages: { s1: messages.map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  ...extra,
});

/** The reply's agents are ONE block; its done ones are folded until "n done" is pressed. */
const openDone = () => { const b = document.querySelector('[data-agents-done-fold][aria-expanded="false"]'); if (b) fireEvent.click(b); };

describe('IDX-1259: the reply\'s agents block and the Agents group', () => {
  it('nothing opens by itself: two finished agents are one block with a closed "2 done" fold, the panel stays shut and focus is where it was', () => {
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn()) });
    expect(document.querySelectorAll('[data-agents-block]')).toHaveLength(1);
    expect(document.querySelector('[data-agents-header]')).toHaveTextContent('2 helpers · 2 done');
    expect(document.querySelector('[data-agents-done-fold]')).toHaveTextContent('2 done');
    expect(document.querySelectorAll('[data-run-row]')).toHaveLength(0);
    openDone();
    expect(document.querySelectorAll('[data-run-row]')).toHaveLength(2);
    expect(store.getState().rightPanel.open).toBe(false);
    expect(detailsMemory.tabs('s1')).toEqual([]);
    expect(document.body).toHaveFocus();
  });
  it('a row says task and its one-line result; a click opens that run in the Agents group, never in Opened', async () => {
    const { user, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn()) });
    openDone();
    const row = document.querySelector('[data-run-row="toolu_A"]') as HTMLElement;
    expect(row).toHaveTextContent('Map callers');
    expect(row).toHaveTextContent('Found 14 callers');
    await user.click(row);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'info' }); // ticket 1600: the Work tab of Details
    expect(useWorkOpen.getState().byChat['s1']).toBe('toolu_A');
    expect(detailsMemory.tabs('s1')).toEqual([]);
  });
  it('Open all opens the group on its list', async () => {
    const { user, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn()) });
    await user.click(document.querySelector('[data-agents-open-all]') as HTMLElement);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'info' });
    expect(useWorkOpen.getState().byChat['s1']).toBeNull();
  });
  it('a failed run stays in the block with its error on its line, at Summary level too', () => {
    const msgs = turn();
    msgs.push(makeMessage({ id: 'task:b', role: 'system', parts: [{ type: 'task', taskId: 'b', toolUseId: 'toolu_B', taskType: 'local_agent', description: 'Review tests', status: 'failed', background: false, startedAt: 1, error: 'out of context' }], ts: 21 }));
    usePrefs.getState().update({ detailLevel: 'summary' });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(msgs) });
    const row = document.querySelector('[data-run-row="toolu_B"]') as HTMLElement;
    expect(row).toHaveAttribute('data-run-state', 'stopped');
    expect(row.querySelector('[data-run-line]')).toHaveTextContent('out of context');
  });
  it('IDX-342: a running row in Work shows the model-written progress line, follows the next one, and falls back to the step when none comes (Gemini)', () => {
    const task = (summary?: string): Message => makeMessage({ id: 'task:a', role: 'system', parts: [{ type: 'task', taskId: 'a', toolUseId: 'toolu_A', taskType: 'local_agent', description: 'Map callers', status: 'running', background: false, startedAt: 1, ...(summary ? { summary } : {}) }], ts: 21 });
    const base = turn(1, true);
    const { store } = renderWithIdx(<WorkTab sessionId="s1" projectId="p1" />, { state: state([...base, task()], { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov' }) } }) });
    const chip = () => document.querySelector('[data-roster-row="toolu_A"]') as HTMLElement; // ticket 1877: a running helper is listed in Work, not in the thread
    expect(chip()).toHaveTextContent('Using Bash'); // no summary: the step, silently
    const put = (m: Message) => act(() => { store.setState((st) => ({ messages: { ...st.messages, s1: [...st.messages.s1!.filter((x) => x.id !== 'task:a'), { ...m, sessionId: 's1' }] } })); });
    put(task('Checking the login tests'));
    expect(chip()).toHaveTextContent('Checking the login tests');
    put(task('Fixing the redirect'));
    expect(chip()).toHaveTextContent('Fixing the redirect');
    expect(chip()).not.toHaveTextContent('Checking the login tests');
  });
  it('Details shows the prompt, the steps and the result, and a running run adds steps live', () => {
    detailsMemory.open('s1', A);
    const { store } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn(1, true), { rightPanel: { open: true, tab: 'details' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov' }) } }) });
    const view = screen.getByTestId('agent-view');
    expect(within(view).getByTestId('agent-prompt')).toHaveTextContent('Prompt for Map callers');
    expect(within(view).getByTestId('agent-steps')).toHaveTextContent('step 0');
    expect(view).toHaveTextContent('Still working');
    act(() => {
      store.setState((s) => ({ messages: { ...s.messages, s1: [...s.messages.s1!, makeMessage({ id: 'sub9', sessionId: 's1', role: 'assistant', parentToolUseId: 'toolu_A', parts: [{ type: 'tool_use', id: 'toolu_S9', name: 'Bash', input: { command: 'later step' } }], ts: 30 })] } }));
    });
    expect(screen.getByTestId('agent-steps')).toHaveTextContent('later step');
  });
  it('an item whose messages are not loaded reads "no longer available", calmly', () => {
    detailsMemory.open('s1', ref('toolu_GONE'));
    renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn()) });
    expect(screen.getAllByText(DETAILS.copy.gone).length).toBeGreaterThan(0);
  });
  it('IDX-1151: the chat in front going away and coming back keeps Details alive (no hook-order crash, React error 300/310)', () => {
    detailsMemory.open('s1', A);
    const { store } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn(), { rightPanel: { open: true, tab: 'details' } }) });
    expect(screen.getByTestId('agent-view')).toBeInTheDocument();
    // New chat, a closed chat, or a project switch: no chat in front while the panel stays open.
    act(() => { store.setState({ activeSessionByProject: {} }); });
    expect(screen.getAllByText(DETAILS.copy.empty).length).toBeGreaterThan(0);
    act(() => { store.setState({ activeSessionByProject: { p1: 's1' } }); });
    expect(screen.getByTestId('agent-view')).toBeInTheDocument();
  });
  it('IDX-631: nothing open says "Nothing open" once (the body); ticket 1338: no tab and no name repeated above it', () => {
    renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn()) });
    expect(screen.getAllByText(DETAILS.copy.empty)).toHaveLength(1);
    expect(screen.queryAllByRole('tab')).toHaveLength(0);
    expect(document.querySelector('[data-details-header]')).toBeNull();
  });
});

describe('ticket 259: keys and focus in Details', () => {
  // ticket 1338: ] and [ move along the open tabs (wrapping); W closes the tab in front; the last one leaves the empty state, the pane stays.
  it('] and [ step through the open tabs; W closes the item', async () => {
    detailsMemory.open('s1', A); detailsMemory.open('s1', B); detailsMemory.open('s1', A);
    const { user, store } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn(), { rightPanel: { open: true, tab: 'details' } }) });
    (document.querySelector('[data-details-header]') as HTMLElement).focus();
    await user.keyboard(']');
    expect(detailsMemory.get('s1').active).toEqual(B);
    await user.keyboard('[['); // one "[" (user-event escapes a bracket by doubling it)
    expect(detailsMemory.get('s1').active).toEqual(A);
    await user.keyboard('w');
    expect(detailsMemory.tabs('s1')).toEqual([B]);
    await waitFor(() => expect(document.activeElement).toHaveAttribute('data-details-header')); // focus moved on to the tab now in front
    await user.keyboard('w');
    expect(detailsMemory.tabs('s1')).toEqual([]);
    expect(store.getState().rightPanel.open).toBe(true);
  });
  it('Esc closes Details, keeps what was open, and a second Esc goes to the message box', async () => {
    detailsMemory.open('s1', A);
    const { user, store } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn(), { rightPanel: { open: true, tab: 'details' } }) });
    (document.querySelector('[data-details-header]') as HTMLElement).focus();
    const before = store.getState().composerFocus;
    await user.keyboard('{Escape}');
    expect(store.getState().rightPanel.open).toBe(false);
    expect(detailsMemory.get('s1').active).toEqual(A); // closing the panel keeps what was open
    expect(store.getState().composerFocus).toBe(before + 1);
  });
  it('typing in a text field inside the panel never triggers the item keys', async () => {
    detailsMemory.open('s1', A);
    const { user } = renderWithIdx(<><input aria-label="x" /><DetailsView projectId="p1" /></>, { state: state(turn(), { rightPanel: { open: true, tab: 'details' } }) });
    await user.click(screen.getByLabelText('x'));
    await user.keyboard('w]');
    expect(detailsMemory.get('s1').active).toEqual(A);
  });
  it('IDX-790 D27: Details has no Sub-agents or Layers tab', () => {
    renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn(), { rightPanel: { open: true, tab: 'details' } }) });
    expect(screen.queryByRole('button', { name: 'Sub-agents' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Layers' })).toBeNull();
    expect(screen.queryByTestId('subagent-board-toggle')).toBeNull();
    expect(screen.queryByTestId('context-layers-toggle')).toBeNull();
  });
});
