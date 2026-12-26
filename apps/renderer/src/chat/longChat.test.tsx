import { act, fireEvent, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it, beforeEach } from 'vitest';
import { LONG_CHAT } from '#config';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { BackgroundBoth } from '../test/BackgroundBoth';
import { PromptRail } from './PromptRail';
import { Transcript } from './Transcript';
import { buildTimeline, type TaskPart } from './timeline';
import { groupAgents, resetLeaveMemory, stepLeave } from './longChat';

const agent = (id: string, text: string, isError = false) => {
  const call = makeMessage({ id: `a-${id}`, role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id, name: 'Agent', input: { subagent_type: 'Explore', description: text, prompt: 'p' } }] });
  const result = makeMessage({ id: `tool:${id}`, role: 'tool', ts: 3, parts: [{ type: 'tool_result', id, output: 'ok', isError }] });
  return [call, result];
};

describe('IDX-1259 one block of agents per reply', () => {
  it('makes ONE block of every agent of a reply, where the first stood, and a new message starts a new block', () => {
    const messages = [
      makeMessage({ id: 'u', role: 'user', ts: 1, parts: [textPart('go')] }),
      ...agent('t1', 'one'),
      ...agent('t2', 'two'),
      ...agent('t3', 'three', true),
      makeMessage({ id: 'u2', role: 'user', ts: 10, parts: [textPart('again')] }),
      ...agent('t4', 'four'),
    ];
    const grouped = groupAgents(buildTimeline(messages, false));
    const blocks = grouped.filter((i) => i.kind === 'agents-block');
    expect(blocks.map((b) => (b.kind === 'agents-block' ? b.items.map((a) => a.call.id) : []))).toEqual([['t1', 't2', 't3'], ['t4']]);
    expect(grouped.some((i) => i.kind === 'agent')).toBe(false);
  });
});

describe('IDX-802 new since you left', () => {
  it('marks the first message after the watermark and does not move it', () => {
    const here = stepLeave(undefined, true, ['a']);
    const away = stepLeave(here, false, ['a']);
    const back = stepLeave(away, true, ['a', 'b', 'c']);
    expect(back.dividerId).toBe('b');
    expect(back.scrolled).toBe(false);
    const later = stepLeave({ ...back, scrolled: true }, true, ['a', 'b', 'c', 'd']);
    expect(later.dividerId).toBe('b');
    const stillAway = stepLeave(away, false, ['a', 'b']);
    expect(stillAway.seenId).toBe('a');
  });
});

const task = (o: Partial<TaskPart>): TaskPart => ({
  type: 'task', taskId: 'a', toolUseId: 'toolu_A', taskType: 'local_agent', description: 'Look', status: 'completed', background: true, startedAt: 1, ...o,
});

describe('IDX-1259 background list', () => {
  const stateOf = (tasks: TaskPart[]) => ({
    activeProjectId: 'p1',
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
    messages: { s1: tasks.map((t, i) => makeMessage({ id: `task:${t.taskId}`, role: 'system', parts: [t], ts: i + 1 })) },
  });
  it('one block holds everything behind the chat: a running sub-agent alone is in it too (one home, one count)', () => {
    renderWithIdx(<BackgroundBoth />, { state: stateOf([task({ taskId: 'run', status: 'running', description: 'Still going' })]) });
    expect(screen.getByTestId('background-work').querySelector('[data-bg-summary]')).toHaveTextContent(/^1 running/);
  });
  it('still lists a running shell job beside an agent, under one count', async () => {
    const { user } = renderWithIdx(<BackgroundBoth overview />, {
      state: stateOf([task({ taskId: 'run', status: 'running', description: 'Still going' }), task({ taskId: 'sh', toolUseId: 'toolu_S', taskType: 'local_bash', status: 'running', description: 'npm run watch' })]),
    });
    const strip = screen.getByTestId('bgboth');
    expect(strip.querySelector('[data-bg-summary]')).toHaveTextContent('2 running');
    // The line never holds rows; the shell job is in the Details list (the worker's jobs fold, closed until opened).
    expect(strip.querySelector('[data-testid=background-work] [data-bg-job]')).toBeNull();
    await user.click(screen.getByRole('button', { name: /1 job/ }));
    expect(strip.querySelector('[data-bg-region] [data-bg-job="sh"]')).toBeTruthy();
  });
});

function RailHostEmpty() {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div>
      <div ref={ref} data-transcript-scroller><div role="log" /></div>
      <PromptRail scroller={ref} sessionId="s1" />
    </div>
  );
}

function RailHost() {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="relative">
      <div ref={ref} data-transcript-scroller style={{ height: 40, overflow: 'auto' }}>
        <div role="log" data-prompts="p0 p1 p2 p3 p4 p5 p6 p7">{Array.from({ length: 8 }, (_, i) => <div key={i} data-user-row data-prompt-id={`p${i}`}>row {i}</div>)}</div>
      </div>
      <PromptRail scroller={ref} sessionId="s1" />
    </div>
  );
}

describe('IDX-802 prompt rail', () => {
  it('draws one tick per prompt and jumps on click', () => {
    renderWithIdx(<RailHost />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) } } });
    const rail = screen.getByTestId('prompt-rail');
    expect(rail.querySelectorAll('[data-prompt-tick]')).toHaveLength(8);
    expect(rail.querySelector('[data-prompt-tick="1"]')).toHaveAttribute('aria-label', 'Jump to prompt 2');
    fireEvent.click(rail.querySelector('[data-prompt-tick="7"]') as HTMLElement);
  });

  it('counts prompts that land after the rail mounts', async () => {
    renderWithIdx(<RailHostEmpty />, { state: { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) } } });
    expect(screen.queryByTestId('prompt-rail')).toBeNull();
    act(() => {
      // The thread lists its prompts on the log.
      document.querySelector('[data-transcript-scroller] [role=log]')!.setAttribute('data-prompts', 'one two');
    });
    expect((await screen.findByTestId('prompt-rail')).querySelectorAll('[data-prompt-tick]')).toHaveLength(2);
  });
});

describe('IDX-802 divider in the transcript', () => {
  beforeEach(() => resetLeaveMemory());
  const state = (texts: string[]) => ({
    activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
    projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo' as const, path: '/tmp/site' }) },
    sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' as const }) },
    messages: { s1: texts.map((text, i) => makeMessage({ id: `m${i}`, role: i % 2 === 0 ? 'user' as const : 'assistant' as const, parts: [textPart(text)], ts: i + 1 })) },
    messagesLoad: { s1: { status: 'ready' as const, error: null } },
  });
  it('shows the divider above the first message that arrived while the window was blurred', async () => {
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(['hello', 'there']) });
    await act(async () => { window.dispatchEvent(new Event('blur')); });
    act(() => {
      store.setState((s) => ({
        messages: { ...s.messages, s1: [...s.messages.s1!, makeMessage({ id: 'm2', role: 'assistant', parts: [textPart('while you were away')], ts: 9 })] },
      }));
    });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(await screen.findByText('New since you left')).toBeInTheDocument();
    const sep = document.querySelector('[data-new-since]');
    const row = [...document.querySelectorAll('[data-user-row], [data-answer], [data-streaming]')].find((el) => el.textContent?.includes('while you were away'));
    expect(sep && row && (sep.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING)).toBeTruthy();
  });
  it('ticket 1659: the divider shows once even when the first new message is split into several rows', async () => {
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(['hello', 'there']) });
    await act(async () => { window.dispatchEvent(new Event('blur')); });
    act(() => {
      store.setState((s) => ({
        messages: { ...s.messages, s1: [...s.messages.s1!, makeMessage({ id: 'm2', role: 'assistant', ts: 9, parts: [
          textPart('before the tool'),
          { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } },
          textPart('after the tool'),
        ] })] },
      }));
    });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(await screen.findByText('New since you left')).toBeInTheDocument();
    expect(document.querySelectorAll('[data-new-since]')).toHaveLength(1);
  });
  it('coming back never scrolls the reader (the divider only marks the spot)', async () => {
    const { store } = renderWithIdx(<div data-transcript-scroller><Transcript sessionId="s1" /></div>, { state: state(['hello', 'there']) });
    const scroller = document.querySelector<HTMLElement>('[data-transcript-scroller]')!;
    scroller.scrollTop = 7;
    await act(async () => { window.dispatchEvent(new Event('blur')); });
    act(() => {
      store.setState((s) => ({
        messages: { ...s.messages, s1: [...s.messages.s1!, makeMessage({ id: 'm2', role: 'assistant', parts: [textPart('while you were away')], ts: 9 })] },
      }));
    });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(await screen.findByText('New since you left')).toBeInTheDocument();
    expect(scroller.scrollTop).toBe(7);
  });
  it('IDX-1143: a chat opened while its history is still loading in an unfocused window does not mark the whole history new when focus comes', async () => {
    const loading = { ...state([]), messagesLoad: { s1: { status: 'loading' as const, error: null } } };
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: loading });
    await act(async () => { window.dispatchEvent(new Event('blur')); });
    act(() => {
      store.setState((s) => ({
        messages: { ...s.messages, s1: [makeMessage({ id: 'm0', role: 'user', parts: [textPart('Make the files.')], ts: 1 }), makeMessage({ id: 'm1', role: 'assistant', parts: [textPart('Done.')], ts: 2 })] },
        messagesLoad: { ...s.messagesLoad, s1: { status: 'ready' as const, error: null } },
      }));
    });
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(await screen.findByText('Make the files.')).toBeInTheDocument();
    expect(screen.queryByText('New since you left')).toBeNull();
  });
});
