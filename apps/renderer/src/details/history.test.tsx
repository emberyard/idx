import { DETAILS, shortcutCollisions } from '#config';
import { act, fireEvent, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { DetailsView } from './DetailsView';
import { detailsMemory, resetDetailsMemoryForTests } from './detailsMemory';

const ref = (id: string) => ({ kind: 'agent' as const, id });
const A = ref('toolu_A'); const B = ref('toolu_B'); const C = ref('toolu_C');

describe('ticket 267: back and forward through what was shown', () => {
  it('every new item goes on the history; back and forward move along it; a new item cuts off what was ahead', () => {
    detailsMemory.open('c1', A); detailsMemory.open('c1', B); detailsMemory.open('c1', C);
    expect(detailsMemory.get('c1').history).toEqual([A, B, C]);
    expect(detailsMemory.go('c1', -1)).toEqual(B);
    expect(detailsMemory.get('c1')).toMatchObject({ active: B, cursor: 1 });
    expect(detailsMemory.canGo('c1', 1)).toBe(true);
    expect(detailsMemory.go('c1', -1)).toEqual(A);
    expect(detailsMemory.go('c1', -1)).toBeNull();
    detailsMemory.go('c1', 1);
    detailsMemory.open('c1', ref('toolu_D'));
    expect(detailsMemory.get('c1').history).toEqual([A, B, ref('toolu_D')]);
    expect(detailsMemory.canGo('c1', 1)).toBe(false);
  });
  it('showing the same item again adds nothing; going back does not add either; the oldest entry drops past the cap', () => {
    detailsMemory.open('c1', A); detailsMemory.open('c1', A);
    expect(detailsMemory.get('c1').history).toEqual([A]);
    detailsMemory.open('c1', B); detailsMemory.go('c1', -1);
    expect(detailsMemory.get('c1').history).toEqual([A, B]);
    for (let i = 0; i < DETAILS.historyMax + 5; i++) detailsMemory.open('c2', ref(`x${i}`));
    const h = detailsMemory.get('c2');
    expect(h.history).toHaveLength(DETAILS.historyMax);
    expect(h.history.at(-1)).toEqual(ref(`x${DETAILS.historyMax + 4}`));
    expect(h.cursor).toBe(DETAILS.historyMax - 1);
  });
  it('an item that was closed comes back as the preview tab', () => {
    detailsMemory.open('c1', A); detailsMemory.open('c1', B);
    detailsMemory.close('c1', B);
    detailsMemory.close('c1', A);
    expect(detailsMemory.tabs('c1')).toEqual([]);
    detailsMemory.go('c1', -1);
    expect(detailsMemory.get('c1')).toMatchObject({ preview: A, active: A });
    detailsMemory.go('c1', 1);
    expect(detailsMemory.get('c1')).toMatchObject({ preview: B, active: B });
  });
  it('a pinned item is simply activated, not copied into the preview tab', () => {
    detailsMemory.open('c1', A); detailsMemory.pin('c1', A); detailsMemory.open('c1', B);
    detailsMemory.go('c1', -1);
    expect(detailsMemory.get('c1')).toMatchObject({ pinned: [A], preview: B, active: A });
  });
  it('history and cursor survive a restart; an older stored entry without them still reads', () => {
    detailsMemory.open('c1', A); detailsMemory.open('c1', B); detailsMemory.go('c1', -1);
    detailsMemory.flush();
    resetDetailsMemoryForTests();
    expect(detailsMemory.get('c1')).toMatchObject({ history: [A, B], cursor: 0 });
    localStorage.setItem(`${DETAILS.keyPrefix}old`, JSON.stringify({ v: { pinned: [A], preview: null, active: A }, at: Date.now() }));
    expect(detailsMemory.get('old')).toMatchObject({ pinned: [A], history: [], cursor: -1, follow: false });
  });
  it('the keys are ⌥← and ⌥→ (back, forward) and F (follow): no chord collides', () => {
    for (const id of ['details.back', 'details.forward', 'details.follow'] as const) expect(shortcutCollisions(id)).toEqual([]);
  });
});

const agentUse = (id: string, desc: string): Part => ({ type: 'tool_use', id, name: 'Agent', input: { description: desc, subagent_type: 'Explore', prompt: `Prompt for ${desc}` } });
const task = (id: string, status: 'running' | 'completed'): Message => makeMessage({ id: `task:${id}`, role: 'system', parts: [{ type: 'task', taskId: id, toolUseId: id, taskType: 'local_agent', description: id, status, background: true, startedAt: 1 }], ts: 5 });
const turn = (extra: Message[] = []): Message[] => [
  makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }),
  makeMessage({ id: 'a1', role: 'assistant', parts: [agentUse('toolu_A', 'Map callers'), agentUse('toolu_B', 'Review tests')], ts: 2 }),
  makeMessage({ id: 'tool:A', role: 'tool', parts: [{ type: 'tool_result', id: 'toolu_A', output: 'Done A', isError: false }], ts: 3 }),
  task('toolu_A', 'completed'),
  ...extra,
];
const state = (messages: Message[]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov' }) },
  messages: { s1: messages.map((m) => ({ ...m, sessionId: 's1' })) },
  messagesLoad: { s1: { status: 'ready' as const, error: null } },
  rightPanel: { open: true, tab: 'details' as const },
});
const setMessages = (store: { setState: (f: (s: never) => never) => void }, messages: Message[]) =>
  act(() => { (store as unknown as { setState: (p: unknown) => void }).setState({ messages: { s1: messages.map((m) => ({ ...m, sessionId: 's1' })) } }); });

describe('ticket 267: back and forward in the panel', () => {
  it('the buttons follow the history and ⌥← / ⌥→ work from inside the panel but not while typing', async () => {
    detailsMemory.open('s1', A); detailsMemory.open('s1', B);
    const { user } = renderWithIdx(<><input aria-label="x" /><DetailsView projectId="p1" /></>, { state: state(turn([task('toolu_B', 'completed')])) });
    const back = screen.getByRole('button', { name: DETAILS.copy.back });
    const fwd = screen.getByRole('button', { name: DETAILS.copy.forward });
    expect(back).toBeEnabled(); expect(fwd).toBeDisabled();
    await user.click(back);
    expect(detailsMemory.get('s1').active).toEqual(A);
    expect(fwd).toBeEnabled();
    (document.querySelector('[data-details-header]') as HTMLElement).focus();
    await user.keyboard('{Alt>}{ArrowRight}{/Alt}');
    expect(detailsMemory.get('s1').active).toEqual(B);
    await user.click(screen.getByLabelText('x'));
    await user.keyboard('{Alt>}{ArrowLeft}{/Alt}');
    expect(detailsMemory.get('s1').active).toEqual(B);
  });
});

describe('ticket 268: Follow agent', () => {
  it('is off by default and says what it does; turning it on shows the running sub-agent, and the next one when it starts', () => {
    detailsMemory.open('s1', A);
    const { store } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn([task('toolu_B', 'running')])) });
    const toggle = screen.getByRole('button', { name: DETAILS.copy.follow });
    expect(toggle).toHaveAttribute('aria-pressed', 'false');
    expect(screen.queryByTestId('follow-status')).toBeNull();
    act(() => detailsMemory.setFollow('s1', true));
    expect(detailsMemory.get('s1')).toMatchObject({ follow: true, active: B });
    expect(screen.getByTestId('follow-status')).toHaveTextContent('Following the running sub-agent');
    expect(screen.getByTestId('agent-title')).toBeInTheDocument();
    // B finishes: the panel keeps showing it; "idle" says so
    setMessages(store, turn([task('toolu_B', 'completed')]));
    expect(detailsMemory.get('s1').active).toEqual(B);
    expect(screen.getByTestId('follow-status')).toHaveTextContent('no sub-agent is running now');
  });
  it('switching the content never moves focus: a text field being typed in keeps it', () => {
    const { store } = renderWithIdx(<><textarea aria-label="Message" /><DetailsView projectId="p1" /></>, { state: state(turn()) });
    act(() => detailsMemory.setFollow('s1', true));
    const box = screen.getByLabelText('Message') as HTMLTextAreaElement;
    box.focus();
    setMessages(store, turn([task('toolu_B', 'running')]));
    expect(detailsMemory.get('s1').active).toEqual(B);
    expect(document.activeElement).toBe(box);
  });
  it('opening something yourself pauses it ("Paused · Resume following"); Resume brings the running one back; ⌥F and the button toggle it, a bare F does nothing (ticket 365)', async () => {
    const { store, user } = renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn([task('toolu_B', 'running')])) });
    act(() => detailsMemory.setFollow('s1', true));
    expect(detailsMemory.get('s1').active).toEqual(B);
    act(() => detailsMemory.open('s1', A));
    expect(detailsMemory.get('s1')).toMatchObject({ paused: true, active: A });
    const bar = screen.getByTestId('follow-status');
    expect(bar).toHaveAttribute('data-paused');
    // a new running agent does not pull the panel while paused
    setMessages(store, turn([task('toolu_B', 'running'), task('toolu_C', 'running')]));
    expect(detailsMemory.get('s1').active).toEqual(A);
    await user.click(within(bar).getByRole('button', { name: DETAILS.copy.resumeFollow }));
    expect(detailsMemory.get('s1')).toMatchObject({ paused: false, active: B });
    (document.querySelector('[data-details-header]') as HTMLElement).focus();
    await user.keyboard('f');
    expect(detailsMemory.get('s1').follow).toBe(true);
    await user.keyboard('{Alt>}f{/Alt}');
    expect(detailsMemory.get('s1').follow).toBe(false);
    await user.keyboard('{Alt>}f{/Alt}');
    expect(detailsMemory.get('s1').follow).toBe(true);
  });
  it('is NOT remembered across a restart: it is on only when switched on in this run (ticket 365)', () => {
    detailsMemory.setFollow('s1', true);
    detailsMemory.open('s1', A);
    detailsMemory.flush();
    resetDetailsMemoryForTests();
    expect(detailsMemory.get('s1')).toMatchObject({ follow: false, paused: false });
    expect(detailsMemory.get('s2').follow).toBe(false);
  });
  it('it never opens the panel: with Details closed nothing changes in the layout', () => {
    const closed = { ...state(turn([task('toolu_B', 'running')])), rightPanel: { open: false, tab: 'files' as const } };
    const { store } = renderWithIdx(<DetailsView projectId="p1" />, { state: closed });
    act(() => detailsMemory.setFollow('s1', true));
    expect(store.getState().rightPanel.open).toBe(false);
  });
});

describe('IDX-528: header clarity', () => {
  it('Follow shows only when the chat has sub-agents, as a text toggle; no sub-agents, no Follow', () => {
    detailsMemory.open('s1', A);
    const none = renderWithIdx(<DetailsView projectId="p1" />, { state: state([makeMessage({ id: 'u1', role: 'user', parts: [textPart('hi')], ts: 1 })]) });
    expect(screen.queryByRole('button', { name: DETAILS.copy.follow })).toBeNull();
    none.unmount();
    renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn([task('toolu_B', 'running')])) });
    expect(screen.getByRole('button', { name: DETAILS.copy.follow })).toHaveTextContent(DETAILS.copy.followLabel);
  });
  it('Previous / Next item opened show only once there is history to walk', () => {
    detailsMemory.open('s1', A);
    const first = renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn([task('toolu_B', 'completed')])) });
    expect(screen.queryByRole('button', { name: DETAILS.copy.back })).toBeNull();
    first.unmount();
    detailsMemory.open('s1', B);
    renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn([task('toolu_B', 'completed')])) });
    expect(screen.getByRole('button', { name: DETAILS.copy.back })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: DETAILS.copy.forward })).toBeDisabled();
  });
  it('a preview tab carries a Preview marker and a hover text about double-click; a kept tab does not', () => {
    detailsMemory.open('s1', A); detailsMemory.pin('s1', A); detailsMemory.open('s1', B);
    renderWithIdx(<DetailsView projectId="p1" />, { state: state(turn([task('toolu_B', 'completed')])) });
    expect(screen.getAllByTestId('preview-marker')).toHaveLength(1);
    const preview = screen.getAllByRole('tab').find((t) => t.querySelector('[data-testid="preview-marker"]'));
    expect(preview).toBeTruthy();
    vi.useFakeTimers();
    fireEvent.pointerEnter(preview!.parentElement!);
    act(() => { vi.advanceTimersByTime(600); });
    expect(screen.getByRole('tooltip')).toHaveTextContent(DETAILS.copy.previewHint);
    vi.useRealTimers();
    expect(screen.getByRole('button', { name: DETAILS.copy.pinTab })).toBeInTheDocument();
    expect(DETAILS.copy.pinTab).toBe('Keep open');
  });
  it('the empty hint names files, outputs, changes and plans, not only sub-agents', () => {
    for (const w of ['file', 'output', 'change', 'plan', 'sub-agent']) expect(DETAILS.copy.emptyHint).toContain(w);
  });
});
