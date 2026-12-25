import { act, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { makeMessage, makePermission, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const ready = { status: 'ready' as const, error: null };
const state = (messages: ReturnType<typeof makeMessage>[], status: 'working' | 'idle' = 'idle', extra: object = {}) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status }) },
  messages: { s1: messages }, messagesLoad: { s1: ready }, ...extra,
});
const use = (id: string, name: string, input: unknown) => ({ type: 'tool_use' as const, id, name, input });
const res = (id: string, output: string, isError = false) => makeMessage({ id: `tool:${id}`, sessionId: 's1', role: 'tool', parts: [{ type: 'tool_result', id, output, isError }], ts: 3 });
const user = makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 1 });
const asst = (parts: ReturnType<typeof use>[]) => makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts, ts: 2 });
const insideFold = (el: Element) => el.closest('[data-fold]') !== null;

describe('never-hide rules (ticket 248)', () => {
  it('the final answer, the changed-files card and a pending approval never sit inside a fold, with every fold closed', () => {
    const msgs = [
      user, asst([use('t1', 'Edit', { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' })]), res('t1', 'ok'),
      makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('All done here.')], ts: 4 }),
      makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 5000, toolCount: 1 }, { type: 'files_changed', files: [{ path: '/repo/a.ts', add: 1, del: 1 }] }], ts: 5 }),
    ];
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(msgs, 'idle', { permissions: { s1: [makePermission({ id: 'perm1', sessionId: 's1' })] } }) });
    expect(insideFold(screen.getByText('All done here.'))).toBe(false);
    expect(document.querySelector('[data-answer]')).not.toBeNull();
    const changed = screen.getByTestId('result-block'); // ticket 1798: the chip, not a card
    expect(changed.closest('[data-fold]')).toBeNull();
    expect(screen.getByTestId('approval-command-text')).toHaveTextContent('pnpm test');
    expect(insideFold(screen.getByTestId('approval-card'))).toBe(false);
  });
  it('a fold you closed stays closed while new steps and a failure stream in; one you opened stays open', async () => {
    const first = [user, asst([use('t1', 'Bash', { command: 'ls' }), use('t2', 'Bash', { command: 'pnpm test' })]), res('t1', 'a')];
    const { user: u, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state(first, 'working') });
    const row = () => document.querySelector<HTMLElement>('[data-turn-fold]')!; // ticket 1877: the turn's one line
    expect(row()).toHaveAttribute('aria-expanded', 'false'); // a running turn starts folded: its one sign is the running line
    await u.click(row()); // open by hand
    expect(row()).toHaveAttribute('aria-expanded', 'true');
    await u.click(row()); // close by hand
    expect(row()).toHaveAttribute('aria-expanded', 'false');
    act(() => store.setState((s) => ({ messages: { s1: [...s.messages.s1!, res('t2', 'Exit code 1\nboom', true)] } })));
    expect(row()).toHaveAttribute('aria-expanded', 'false'); // the failure does not open the block
    expect(row()).toHaveTextContent('1 failed'); // it says so on the closed row, in place
    await u.click(row());
    const run = document.querySelector<HTMLElement>('[data-work-head] button[aria-expanded="false"]');
    if (run) await u.click(run); // ticket 1895: a run still going keeps its own fold
    const stepBtn = [...document.querySelectorAll('[data-tool-step] button[aria-expanded]')].find((b) => /pnpm test/.test(b.textContent ?? ''));
    expect(stepBtn).toHaveAttribute('aria-expanded', 'true'); // the failed step opens with the block
    act(() => store.setState((s) => ({ messages: { s1: [...s.messages.s1!, makeMessage({ id: 'a9', sessionId: 's1', role: 'assistant', parts: [use('t3', 'Bash', { command: 'pwd' })], ts: 9 })] } })));
    expect(row()).toHaveAttribute('aria-expanded', 'true');
  });
  it('a failure that a later identical step fixed is not counted or shown in red on the turn', () => {
    const msgs = [user, asst([use('t1', 'Bash', { command: 'pnpm test' }), use('t2', 'Bash', { command: 'pnpm test' })]), res('t1', 'Exit code 1\nx', true), res('t2', 'ok'),
      makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 5000, toolCount: 2 }], ts: 6 })];
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(msgs) });
    const line = document.querySelector<HTMLElement>('[data-turn-fold]')!;
    expect(line).toHaveTextContent('2 steps');
    expect(line).not.toHaveTextContent('failed');
    expect(line.querySelector('[data-failed-count]')).toBeNull();
    expect(document.querySelector('[data-turn-in-view]')).toBeNull();
  });
  it('a failed subagent shows its error on its row in the agents block', () => {
    const msgs = [user, asst([use('t1', 'Agent', { subagent_type: 'Explore', description: 'Look around', prompt: 'x' })]), res('t1', 'Agent crashed: out of context', true),
      makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 5000, toolCount: 1 }], ts: 6 })];
    renderWithIdx(<Transcript sessionId="s1" />, { state: state(msgs) });
    // The failure is always on the block's row (never folded away): red, with its own words.
    const row = document.querySelector('[data-run-row="t1"]') as HTMLElement;
    expect(row.querySelector('[data-run-line]')).toHaveTextContent('Agent crashed: out of context');
    expect(row).toHaveAttribute('data-run-state', 'stopped');
  });
});
