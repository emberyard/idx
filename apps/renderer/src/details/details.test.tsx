import { DETAILS, shortcutCollisions } from '#config';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { Transcript } from '../chat/Transcript';
import { detailsPlacement, drawerWidth } from '../shell/layout';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usePrefs } from '../theme/prefs';
import { DetailsView } from './DetailsView';
import { detailsMemory, resetDetailsMemoryForTests } from './detailsMemory';
import { parseItemRef } from './itemRef';
import { firstLine } from './agentFacts';

const ref = (id: string) => ({ kind: 'agent' as const, id });
const A = ref('toolu_A');
const B = ref('toolu_B');

describe('ticket 257: the per-chat Details store (references only)', () => {
  it('a single open takes the preview tab; opening another replaces it; a pinned tab stays', () => {
    detailsMemory.open('c1', A);
    expect(detailsMemory.get('c1')).toMatchObject({ preview: A, active: A, pinned: [] });
    detailsMemory.open('c1', B);
    expect(detailsMemory.tabs('c1')).toEqual([B]);
    detailsMemory.pin('c1', B);
    detailsMemory.open('c1', A);
    expect(detailsMemory.tabs('c1')).toEqual([B, A]);
    detailsMemory.open('c1', B);
    expect(detailsMemory.get('c1').active).toEqual(B);
    expect(detailsMemory.tabs('c1')).toEqual([B, A]);
  });
  it('closing the active tab activates its neighbour; closing the last leaves nothing open', () => {
    detailsMemory.pin('c1', A); detailsMemory.pin('c1', B);
    detailsMemory.close('c1', B);
    expect(detailsMemory.get('c1').active).toEqual(A);
    detailsMemory.close('c1', A);
    expect(detailsMemory.tabs('c1')).toEqual([]);
    expect(detailsMemory.get('c1').active).toBeNull();
  });
  it('comes back after a restart (storage), per chat, and bad stored data is ignored', () => {
    detailsMemory.pin('c1', A); detailsMemory.open('c1', B);
    detailsMemory.flush();
    resetDetailsMemoryForTests();
    expect(detailsMemory.get('c1')).toMatchObject({ pinned: [A], preview: B, active: B });
    expect(detailsMemory.get('c2').active).toBeNull();
    localStorage.setItem(`${DETAILS.keyPrefix}c3`, JSON.stringify({ v: { pinned: [{ kind: 'nope', id: 'x' }, 7], preview: { kind: 'agent' }, active: A }, at: Date.now() }));
    expect(detailsMemory.get('c3')).toMatchObject({ pinned: [], preview: null, active: null });
    expect(parseItemRef({ kind: 'agent', id: 'x'.repeat(DETAILS.itemIdMaxChars) })).toBeNull();
  });
  it('forget drops a chat\'s items', () => {
    detailsMemory.pin('c1', A);
    detailsMemory.forget('c1');
    detailsMemory.flush();
    expect(localStorage.getItem(`${DETAILS.keyPrefix}c1`)).toBeNull();
    expect(detailsMemory.tabs('c1')).toEqual([]);
  });
});

describe('ticket 259: where Details goes', () => {
  it('docks beside the chat from 1100 px when the chat keeps its width; below that, or with a wide sidebar, it is a drawer', () => {
    expect(detailsPlacement(1100, 256)).toBe('dock');
    expect(detailsPlacement(1099, 0)).toBe('drawer');
    expect(detailsPlacement(1100, 420)).toBe('drawer');
    expect(detailsPlacement(2560, 300)).toBe('dock');
  });
  it('a drawer is never narrower than the Details minimum and always leaves a strip of chat to click', () => {
    expect(drawerWidth(300, 720)).toBe(DETAILS.panelMinWidth);
    expect(drawerWidth(2000, 720)).toBeLessThan(720);
  });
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

/** ticket 802: two finished sub-agents share one row until it is opened. */
const openFinished = () => { const b = document.querySelector('[data-finished-agents] button'); if (b) fireEvent.click(b); };

describe('ticket 258: the sub-agent chip and the Details view', () => {
  it('nothing opens by itself: finished sub-agents share one closed row, the panel stays shut and focus is where it was', () => {
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn()) });
    expect(document.querySelector('[data-finished-agents]')).toHaveTextContent('2 sub-agents finished');
    expect(document.querySelectorAll('[data-detail-chip]')).toHaveLength(0);
    openFinished();
    expect(document.querySelectorAll('[data-detail-chip]')).toHaveLength(2);
    expect(store.getState().rightPanel.open).toBe(false);
    expect(detailsMemory.tabs('s1')).toEqual([]);
    expect(document.body).toHaveFocus();
  });
  it('a chip says name, status, steps and its one-line result; a click opens it in Details and a second click closes it (and the empty panel)', async () => {
    const { user, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(turn()) });
    openFinished();
    const chip = document.querySelector('[data-detail-chip="agent:toolu_A"]') as HTMLElement;
    expect(chip).toHaveTextContent('Explore');
    expect(chip).toHaveTextContent('Map callers');
    expect(chip).toHaveTextContent('1 step');
    expect(chip).toHaveTextContent('Found 14 callers');
    await user.click(chip);
    expect(store.getState().rightPanel).toEqual({ open: true, tab: 'details' });
    expect(detailsMemory.get('s1').active).toEqual(A);
    expect(chip).toHaveAttribute('aria-pressed', 'true');
    await user.click(chip);
    expect(detailsMemory.tabs('s1')).toEqual([]);
    expect(store.getState().rightPanel.open).toBe(false);
  });
  it('O opens (a keyboard open moves focus to the item header)', async () => {
    const { user, store } = renderWithIdx(<><Transcript sessionId="s1" /><DetailsView projectId="p1" /></>, { state: state(turn()) });
    openFinished();
    const chip = document.querySelector('[data-detail-chip="agent:toolu_A"]') as HTMLElement;
    chip.focus();
    await user.keyboard('o');
    expect(store.getState().rightPanel.tab).toBe('details');
    await act(async () => { await new Promise((r) => setTimeout(r, 60)); });
    expect(document.querySelector('[data-details-header]')).toHaveFocus();
  });
  it('a failed run keeps its error on the chip at Summary level too', () => {
    const msgs = turn();
    msgs.push(makeMessage({ id: 'task:b', role: 'system', parts: [{ type: 'task', taskId: 'b', toolUseId: 'toolu_B', taskType: 'local_agent', description: 'Review tests', status: 'failed', background: false, startedAt: 1, error: 'out of context' }], ts: 21 }));
    usePrefs.getState().update({ detailLevel: 'summary' });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(msgs) });
    expect(screen.getByTestId('subagent-error')).toHaveTextContent('out of context');
  });
  it('IDX-342: a running chip shows the model-written progress line, follows the next one, and falls back to the step when none comes (Gemini)', () => {
    const task = (summary?: string): Message => makeMessage({ id: 'task:a', role: 'system', parts: [{ type: 'task', taskId: 'a', toolUseId: 'toolu_A', taskType: 'local_agent', description: 'Map callers', status: 'running', background: false, startedAt: 1, ...(summary ? { summary } : {}) }], ts: 21 });
    const base = turn(1, true);
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state([...base, task()], { sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov' }) } }) });
    const chip = () => document.querySelector('[data-detail-chip="agent:toolu_A"]') as HTMLElement;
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
  it('IDX-631: nothing open says "Nothing open" once (the body), the header stays empty', () => {
    renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn()) });
    expect(screen.getAllByText(DETAILS.copy.empty)).toHaveLength(1);
    expect(document.querySelector('[data-details-header]')!.textContent).toBe('');
  });
});

describe('ticket 259: keys and focus in Details', () => {
  it('] and [ step through the chat\'s sub-agents; W closes the item', async () => {
    detailsMemory.open('s1', A);
    const { user, store } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn(), { rightPanel: { open: true, tab: 'details' } }) });
    (document.querySelector('[data-details-header]') as HTMLElement).focus();
    await user.keyboard(']');
    expect(detailsMemory.get('s1').active).toEqual(B);
    await user.keyboard('[[');
    expect(detailsMemory.get('s1').active).toEqual(A);
    await user.keyboard('w');
    expect(detailsMemory.tabs('s1')).toEqual([]);
    expect(store.getState().rightPanel.open).toBe(false);
  });
  it('Esc closes Details and returns focus to the chip that opened it; Esc on the chip goes to the message box', async () => {
    const { user, store } = renderWithIdx(<><Transcript sessionId="s1" /><DetailsView projectId="p1" /></>, { state: state(turn()) });
    openFinished();
    const chip = document.querySelector('[data-detail-chip="agent:toolu_A"]') as HTMLElement;
    await user.click(chip);
    expect(store.getState().rightPanel.open).toBe(true);
    (document.querySelector('[data-details-header]') as HTMLElement).focus();
    const before = store.getState().composerFocus;
    await user.keyboard('{Escape}');
    expect(store.getState().rightPanel.open).toBe(false);
    expect(chip).toHaveFocus();
    expect(detailsMemory.get('s1').active).toEqual(A); // closing the panel keeps what was open
    expect(store.getState().composerFocus).toBe(before);
    await user.keyboard('{Escape}');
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
