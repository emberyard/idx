import type { LabRow } from '@idx/protocol/schemas';
import { act, fireEvent, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { foldMemory } from '../store/foldMemory';
import { useLabsStore } from '../store/labs';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { followToolDefault, followTarget, followWorkDefault } from './follow';
import { buildTimeline } from './timeline';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const ID = 'chats.follow-mode';
const labRow = (state: LabRow['state'], projects: string[] = []): LabRow => ({ id: ID, name: 'Follow mode', what: 'w', writes: 'Nothing.', since: '0.1.60', ships: 'off', limited: { kind: 'projects' }, state, projects, cap: null });
const setLab = (state: LabRow['state'], projects: string[] = []) => useLabsStore.setState({ snapshot: { features: [labRow(state, projects)] }, load: 'ready' });
afterEach(() => { useLabsStore.setState({ snapshot: null, load: 'loading' }); foldMemory.clear('s1'); });

const use = (id: string, name: string, input: unknown) => ({ type: 'tool_use' as const, id, name, input });
const res = (id: string, output: string, isError = false) => makeMessage({ id: `tool:${id}`, sessionId: 's1', role: 'tool', parts: [{ type: 'tool_result', id, output, isError }], ts: 3 });
const base = [makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 1 })];
const running = (extra: Msg[] = []): Msg[] => [
  ...base,
  makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [use('t1', 'Bash', { command: 'ls' }), use('t2', 'Bash', { command: 'pwd' }), use('t3', 'Read', { file_path: '/r/a.ts' })] }),
  res('t1', 'a.ts'), res('t2', '/r'), ...extra,
];
type Msg = ReturnType<typeof makeMessage>;
const state = (status: 'working' | 'idle', messages: Msg[]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } },
});
const steps = () => [...document.querySelectorAll('[data-tool-step]')].map((d) => `${d.getAttribute('data-tool-step')}:${d.querySelector('button')?.getAttribute('aria-expanded')}`);

describe('Follow mode logic (IDX-400)', () => {
  it('points at the newest step of the running block only', () => {
    const items = buildTimeline(running(), true);
    const f = followTarget(items)!;
    expect(f.openId).toBe('t3');
    expect([...f.toolIds]).toEqual(['t1', 't2', 't3']);
    expect(followToolDefault(f, 't1', true)).toBe(false);
    expect(followToolDefault(f, 't3', false)).toBe(true);
    expect(followToolDefault(f, 'other', true)).toBe(true);
    // A running block stays folded (the one running line is its sign), whatever the detail level says; another block keeps its own default.
    expect(followWorkDefault(f, f.workId, false)).toBe(false);
    expect(followWorkDefault(f, f.workId, true)).toBe(false);
    expect(followWorkDefault(f, 'work-x', true)).toBe(true);
    expect(followWorkDefault(f, 'work-x', false)).toBe(false);
    expect(followTarget(buildTimeline(running(), false))).toBeNull();
  });
  it('frozen keeps the step it stood on, and nothing else opens', () => {
    const items = buildTimeline(running(), true);
    expect(followTarget(items, { openId: 't2' })!.openId).toBe('t2');
    expect(followTarget(items, { openId: null })!.openId).toBeNull();
    expect(followTarget(items, { openId: 'gone' })!.openId).toBeNull();
  });
});

describe('Follow mode in the transcript (IDX-400)', () => {
  // ticket 1877: the turn's one line opens the turn; a run still going keeps its own fold inside it (ticket 1895).
  const openBlock = () => {
    fireEvent.click(document.querySelector<HTMLElement>('[data-turn-fold]')!);
    fireEvent.click(document.querySelector<HTMLElement>('[data-work-head] button')!);
  };
  it('a running turn stays folded by default (its one sign is the running line); opening it follows the newest step, even when a snapshot says Off', () => {
    setLab('off');
    renderWithIdx(<Transcript sessionId="s1" />, { state: state('working', running()) });
    expect(screen.getByRole('button', { name: /\d+ steps?/ }).getAttribute('aria-expanded')).toBe('false');
    expect(steps()).toEqual([]);
    openBlock();
    expect(steps().at(-1)).toBe('Read:true');
  });
  it('On while working: the block opens, only the newest step is open, a failed one stays open', () => {
    setLab('on');
    const msgs = [
      ...base,
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [use('t1', 'Bash', { command: 'ls' }), use('t2', 'Bash', { command: 'pnpm test' }), use('t3', 'Read', { file_path: '/r/a.ts' })] }),
      res('t1', 'a.ts'), res('t2', 'Exit code 1\nboom', true),
    ];
    renderWithIdx(<Transcript sessionId="s1" />, { state: state('working', msgs) });
    openBlock();
    expect(steps()).toEqual(['Bash:false', 'Bash:true', 'Read:true']);
  });
  it('a hand-opened step stays as the person left it', () => {
    setLab('on');
    foldMemory.set('s1', 't1', true);
    renderWithIdx(<Transcript sessionId="s1" />, { state: state('working', running()) });
    openBlock();
    expect(steps()).toEqual(['Bash:true', 'Bash:false', 'Read:true']);
  });
  it('a click or a wheel pauses it: the followed step stays, later steps do not open', () => {
    setLab('on');
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state('working', running()) });
    openBlock();
    fireEvent.wheel(screen.getByRole('log'));
    const more = [...running(), makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', ts: 4, parts: [use('t4', 'Bash', { command: 'date' })] })];
    act(() => { store.setState({ messages: { s1: more } }); });
    expect(steps()).toEqual(['Bash:false', 'Bash:false', 'Read:true', 'Bash:false']);
  });
  it('follows the newest step as it arrives, then the turn ending releases it', () => {
    setLab('on');
    const { store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state('working', running()) });
    openBlock();
    const more = [...running(), makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', ts: 4, parts: [use('t4', 'Bash', { command: 'date' })] })];
    act(() => { store.setState({ messages: { s1: more } }); });
    expect(steps()).toEqual(['Bash:false', 'Bash:false', 'Read:false', 'Bash:true']);
    act(() => { store.setState((s) => ({ sessions: { ...s.sessions, s1: { ...s.sessions.s1!, status: 'idle' } } })); });
    expect(steps().every((s) => s.endsWith(':false'))).toBe(true);
  });
  it('Limited to other projects: the block is folded here as well', () => {
    setLab('limited', ['other']);
    renderWithIdx(<Transcript sessionId="s1" />, { state: state('working', running()) });
    expect(screen.getByRole('button', { name: /\d+ steps?/ }).getAttribute('aria-expanded')).toBe('false');
  });
});
