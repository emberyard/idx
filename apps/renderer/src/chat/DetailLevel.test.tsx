import { DETAIL_LEVEL, shortcutCollisions } from '#config';
import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { foldMemory } from '../store/foldMemory';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { sanitizePrefs, usePrefs } from '../theme/prefs';
import { cycleChatDetailLevel, foldDefaultOpen, foldIdsOf, setAllFolds, setChatDetailLevel } from './detailLevel';
import { buildTimeline } from './timeline';

const toasts = vi.hoisted(() => ({ calls: [] as { action?: { onClick: () => void } }[] }));
vi.mock('../ui/Toast', async (orig) => ({ ...(await orig<object>()), toast: (t: { action?: { onClick: () => void } }) => { toasts.calls.push(t); } }));
vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const ready = { status: 'ready' as const, error: null };
const use = (id: string, name: string, input: unknown) => ({ type: 'tool_use' as const, id, name, input });
const res = (id: string, output: string, isError = false) => makeMessage({ id: `tool:${id}`, sessionId: 's1', role: 'tool', parts: [{ type: 'tool_result', id, output, isError }], ts: 3 });
const messages = [
  makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 1 }),
  makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [
    { type: 'thinking', text: 'Plan it.\n\nThen do it.' }, use('t1', 'Bash', { command: 'ls' }), use('t2', 'Bash', { command: 'pnpm test' }), use('t3', 'Edit', { file_path: '/r/a.ts', old_string: 'a', new_string: 'b' }),
  ] }),
  res('t1', 'a.ts'), res('t2', 'Exit code 1\nboom', true), res('t3', 'ok'),
  makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('Done.')], ts: 4 }),
  makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 5000, toolCount: 3 }], ts: 5 }),
];
const state = () => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'idle' }) },
  messages: { s1: messages }, messagesLoad: { s1: ready },
});
/** The turn's work line reads as verbs now; it is found by place. */
const workLine = (): HTMLElement => document.querySelector<HTMLElement>('[data-work-head] button')!;
const expanded = (name: RegExp) => screen.getByRole('button', { name }).getAttribute('aria-expanded');
const steps = () => [...document.querySelectorAll('[data-tool-step]')].map((d) => `${d.getAttribute('data-tool-step')} ${(d.querySelector('[data-tool-summary]') ?? d.querySelector('[data-step-label]'))?.textContent}:${d.querySelector('button')?.getAttribute('aria-expanded')}`);

describe('Detail level defaults (ticket 247)', () => {
  it('Summary and Normal keep blocks closed; Everything opens all; a failed step is open at every level', () => {
    expect(foldDefaultOpen('work', 'normal')).toBe(false);
    expect(foldDefaultOpen('work', 'summary')).toBe(false);
    expect(foldDefaultOpen('work', 'everything')).toBe(true);
    expect(foldDefaultOpen('tool', 'normal', { edit: true })).toBe(true);
    expect(foldDefaultOpen('tool', 'normal')).toBe(false);
    expect(foldDefaultOpen('tool', 'summary', { edit: true })).toBe(false);
    for (const l of DETAIL_LEVEL.cycle) expect(foldDefaultOpen('tool', l, { failed: true })).toBe(true);
    expect(foldDefaultOpen('notice', 'everything')).toBe(true);
    expect(foldDefaultOpen('thinking', 'normal')).toBe(false);
  });
  it('the default level is Normal and a stored bad value falls back to it', () => {
    expect(usePrefs.getState().detailLevel).toBe('normal');
    expect(sanitizePrefs({ detailLevel: 'loud' }).detailLevel).toBe('normal');
    expect(sanitizePrefs({ detailLevel: 'everything' }).detailLevel).toBe('everything');
  });
  it('the new shortcuts collide with nothing', () => {
    for (const id of ['folds.expandAll', 'folds.collapseAll', 'detail.cycle'] as const) expect(shortcutCollisions(id)).toEqual([]);
  });
});

describe('Detail level in the transcript', () => {
  it('Normal: block closed; opened, the failed step is open and a one-line edit stays a sentence', async () => {
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state() });
    expect(workLine().getAttribute('aria-expanded')).toBe('false');
    await user.click(workLine());
    expect(steps()).toEqual(['Bash Ran ls:false', 'Bash Ran pnpm test:true', 'Edit /r/a.ts:false']);
  });
  it('Summary: thinking is out of the opened block; only the failed step is open', async () => {
    usePrefs.getState().update({ detailLevel: 'summary' });
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state() });
    await user.click(workLine());
    expect(screen.queryByRole('button', { name: /^Thought/ })).toBeNull();
    expect(steps()).toEqual(['Bash Ran ls:false', 'Bash Ran pnpm test:true', 'Edit /r/a.ts:false']);
  });
  it('Everything: the block, thinking and every step are open', () => {
    usePrefs.getState().update({ detailLevel: 'everything' });
    renderWithIdx(<Transcript sessionId="s1" />, { state: state() });
    expect(workLine().getAttribute('aria-expanded')).toBe('true');
    expect(expanded(/^Thought/)).toBe('true');
    expect(steps().every((s) => s.endsWith(':true'))).toBe(true);
  });
  it('a chat\'s own level beats the Settings default, and changing it resets that chat\'s own clicks, with Undo', async () => {
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state() });
    await user.click(workLine());
    expect(foldMemory.all('s1')).toEqual({ 'work-a1': true });
    act(() => setChatDetailLevel('s1', 'everything'));
    expect(foldMemory.all('s1')).toEqual({});
    expect(foldMemory.level('s1')).toBe('everything');
    expect(expanded(/^Thought/)).toBe('true');
    expect(usePrefs.getState().detailLevel).toBe('normal'); // the Settings default is untouched
    expect(toasts.calls.at(-1)?.action).toBeDefined(); // one toast with Undo
    act(() => toasts.calls.at(-1)!.action!.onClick());
    expect(foldMemory.level('s1')).toBeUndefined();
    expect(foldMemory.all('s1')).toEqual({ 'work-a1': true });
    act(() => setChatDetailLevel('s1', 'summary'));
    act(() => setChatDetailLevel('s1', null)); // back to the Settings default
    expect(foldMemory.level('s1')).toBeUndefined();
  });
  it('the level is remembered with the chat across a reload', () => {
    foldMemory.setLevel('s1', 'everything');
    foldMemory.flush();
    expect(JSON.parse(localStorage.getItem('idx.folds.s1') ?? '{}').v.level).toBe('everything');
  });
  it('cycle steps Summary, Normal, Everything and round', () => {
    expect(cycleChatDetailLevel('s1')).toBe('everything'); // from the default Normal
    expect(cycleChatDetailLevel('s1')).toBe('summary');
    expect(cycleChatDetailLevel('s1')).toBe('normal');
  });
  it('Expand all opens every fold of the chat, Collapse all closes every one (and they reverse each other)', async () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state() });
    const items = buildTimeline(messages, false);
    expect(foldIdsOf(items)).toEqual(['work-a1', 'work-a1:thinking:0', 't1', 't2', 't3']);
    act(() => setAllFolds('s1', items, true));
    expect(workLine().getAttribute('aria-expanded')).toBe('true');
    expect(expanded(/^Thought/)).toBe('true');
    expect(steps().every((s) => s.endsWith(':true'))).toBe(true);
    act(() => setAllFolds('s1', items, false));
    expect(workLine().getAttribute('aria-expanded')).toBe('false');
    act(() => setAllFolds('s1', items, true));
    expect(steps().every((s) => s.endsWith(':true'))).toBe(true);
    act(() => setAllFolds('s1', items, false));
    expect(document.querySelector('[data-steps]')).toBeNull(); // closed, even the failed one, by the user's own Collapse all
  });
});
