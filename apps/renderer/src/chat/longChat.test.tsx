import { act, fireEvent, screen } from '@testing-library/react';
import { useRef } from 'react';
import { describe, expect, it, beforeEach } from 'vitest';
import { LONG_CHAT } from '#config';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { BackgroundWork } from './BackgroundWork';
import { PromptRail } from './PromptRail';
import { Transcript } from './Transcript';
import { buildTimeline, type TaskPart } from './timeline';
import { foldFinishedAgents, resetLeaveMemory, stepLeave } from './longChat';

const agent = (id: string, text: string, isError = false) => {
  const call = makeMessage({ id: `a-${id}`, role: 'assistant', ts: 2, parts: [{ type: 'tool_use', id, name: 'Agent', input: { subagent_type: 'Explore', description: text, prompt: 'p' } }] });
  const result = makeMessage({ id: `tool:${id}`, role: 'tool', ts: 3, parts: [{ type: 'tool_result', id, output: 'ok', isError }] });
  return [call, result];
};

describe('IDX-802 fold finished sub-agents', () => {
  it('folds two or more quiet agents and leaves a failure and a live one alone', () => {
    const messages = [
      makeMessage({ id: 'u', role: 'user', ts: 1, parts: [textPart('go')] }),
      ...agent('t1', 'one'),
      ...agent('t2', 'two'),
      ...agent('t3', 'three', true),
    ];
    const items = buildTimeline(messages, false);
    const folded = foldFinishedAgents(items);
    const group = folded.find((i) => i.kind === 'finished-agents');
    expect(group && group.kind === 'finished-agents' ? group.items.map((a) => a.call.id) : []).toEqual(['t1', 't2']);
    expect(folded.some((i) => i.kind === 'agent' && i.call.id === 't3')).toBe(true);
    expect(LONG_CHAT.finishedAgents(2)).toBe('2 sub-agents finished');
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

describe('IDX-802 background list', () => {
  it('folds finished sub-agents under the running rows', async () => {
    const tasks = [task({ taskId: 'run', status: 'running', description: 'Still going' }), task({ taskId: 'd1', description: 'First look' }), task({ taskId: 'd2', toolUseId: 'toolu_B', description: 'Second look' })];
    const { user } = renderWithIdx(<BackgroundWork sessionId="s1" />, {
      state: {
        activeProjectId: 'p1',
        sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) },
        messages: { s1: tasks.map((t, i) => makeMessage({ id: `task:${t.taskId}`, role: 'system', parts: [t], ts: i + 1 })) },
      },
    });
    const strip = screen.getByTestId('background-work');
    await user.click(strip.querySelector('[data-bg-toggle]') as HTMLElement);
    const fold = strip.querySelector('[data-bg-finished-agents]') as HTMLElement;
    expect(fold).toHaveTextContent('2 sub-agents finished');
    expect(strip.querySelector('[data-bg-job="run"]')).toBeTruthy();
    expect(strip.querySelector('[data-bg-job="d1"]')).toBeNull();
    await user.click(fold.querySelector('button') as HTMLElement);
    expect(strip.querySelector('[data-bg-job="d1"]')).toHaveTextContent('First look');
  });
});

function RailHostEmpty() {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div>
      <div ref={ref} data-transcript-scroller />
      <PromptRail scroller={ref} />
    </div>
  );
}

function RailHost() {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="relative">
      <div ref={ref} data-transcript-scroller style={{ height: 40, overflow: 'auto' }}>
        {Array.from({ length: 8 }, (_, i) => <div key={i} data-user-row>row {i}</div>)}
      </div>
      <PromptRail scroller={ref} />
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
      const el = document.querySelector('[data-transcript-scroller]')!;
      for (const text of ['one', 'two']) {
        const row = document.createElement('div');
        row.setAttribute('data-user-row', '');
        row.textContent = text;
        el.append(row);
      }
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
