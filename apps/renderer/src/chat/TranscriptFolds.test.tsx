import { act, screen, within } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { foldMemory } from '../store/foldMemory';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';

/** ticket 1877: the turn's one line ("Worked 1m 34s · 3 steps · 1 failed"), its header button. */
const workLine = (): HTMLElement => { const b = document.querySelector<HTMLElement>('[data-turn-fold]'); if (!b) throw new Error('no work line'); return b; };

vi.mock('shiki', () => ({ createCssVariablesTheme: () => ({}), codeToHtml: async (c: string) => `<pre>${c}</pre>` }));
const { Transcript } = await import('./Transcript');

const ready = { status: 'ready' as const, error: null };
const state = (sid: string, messages: ReturnType<typeof makeMessage>[], status: 'working' | 'idle' = 'idle') => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: sid },
  sessions: { [sid]: makeSession({ id: sid, projectId: 'p1', status }) },
  messages: { [sid]: messages }, messagesLoad: { [sid]: ready },
});
const toolUse = (id: string, name: string, input: unknown) => ({ type: 'tool_use' as const, id, name, input });
const toolResult = (id: string, output: string, isError = false) => ({ type: 'tool_result' as const, id, output, isError });

/** A finished turn: thinking (2 paragraphs), a passing Bash, a failed Bash, an Edit, then the answer. */
const turn = (sid: string) => [
  makeMessage({ id: 'u1', sessionId: sid, role: 'user', parts: [textPart('fix it')], ts: 1 }),
  makeMessage({ id: 'a1', sessionId: sid, role: 'assistant', ts: 2, parts: [
    { type: 'thinking', text: 'First thought.\n\nSecond thought.' },
    toolUse('tu-ok', 'Bash', { command: 'ls' }),
    toolUse('tu-bad', 'Bash', { command: 'pnpm test' }),
    toolUse('tu-edit', 'Edit', { file_path: '/repo/a.ts', old_string: 'a', new_string: 'b' }),
  ] }),
  makeMessage({ id: 'tool:tu-ok', sessionId: sid, role: 'tool', parts: [toolResult('tu-ok', 'a.ts')], ts: 3 }),
  makeMessage({ id: 'tool:tu-bad', sessionId: sid, role: 'tool', parts: [toolResult('tu-bad', 'Exit code 1\n3 tests failed', true)], ts: 4 }),
  makeMessage({ id: 'tool:tu-edit', sessionId: sid, role: 'tool', parts: [toolResult('tu-edit', 'ok')], ts: 5 }),
  makeMessage({ id: 'a2', sessionId: sid, role: 'assistant', parts: [textPart('Done.')], ts: 6 }),
  makeMessage({ id: 'turn:1', sessionId: sid, role: 'system', parts: [{ type: 'worked', durationMs: 94_000, toolCount: 3 }], ts: 7 }),
];

describe('transcript folds (ticket 246)', () => {
  it('the closed Worked row says what is inside: time, steps, failures', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state('s1', turn('s1')) });
    const row = workLine();
    expect(row).toHaveTextContent('Worked 1m 34s · 3 steps · 1 failed'); // ticket 1940: files are the result block's
    expect(row.querySelector('[data-work-time]')).toHaveTextContent('1m 34s');
    expect(row).toHaveAttribute('aria-expanded', 'false');
    expect(row.querySelector('[data-failed-count]')).toHaveTextContent('1 failed');
    expect(screen.queryByRole('button', { name: /Listed files/ })).toBeNull(); // closed content is not in the page (or the tab order)
  });
  it('every header is one button named by its label: chevron first (left), aria-expanded, aria-controls when open, no Collapse/Expand wording', async () => {
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state('s1', turn('s1')) });
    const row = workLine();
    expect(row.firstElementChild).toHaveAttribute('data-fold-chevron');
    await user.click(row);
    expect(row).toHaveAttribute('aria-expanded', 'true');
    const steps = document.querySelector('[data-turn-steps]') as HTMLElement;
    expect(row).toHaveAttribute('aria-controls', steps.id);
    for (const b of screen.getAllByRole('button', { expanded: false }).concat(screen.getAllByRole('button', { expanded: true }))) {
      if (b.closest('[aria-label="Answer actions"]') || b.getAttribute('aria-haspopup') === 'menu') continue; // ticket 1161 / IDX-1183: answer and message menus are menu buttons, not folds
      expect(b.getAttribute('aria-label') ?? '').not.toMatch(/Collapse|Expand/);
      // v5: every fold carries its chevron after its words.
      expect(b.querySelector('[data-fold-chevron]')).not.toBeNull();
    }
  });
  it('opening the block: the failed step and the edit are open, the passing step is closed; a Thinking row counts its notes', async () => {
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state('s1', turn('s1')) });
    await user.click(workLine());
    expect(screen.getByRole('button', { name: /^Thought/ })).toHaveAttribute('aria-expanded', 'false');
    const steps = document.querySelectorAll<HTMLElement>('[data-tool-step]');
    const byId = Object.fromEntries([...steps].map((s) => [s.querySelector('[data-command-preview]')?.textContent ?? s.querySelector('[data-tool-summary]')?.textContent ?? s.querySelector('[data-step-label]')?.textContent, s]));
    expect(within(byId['Listed files']!).getByRole('button', { name: /Listed files/ })).toHaveAttribute('aria-expanded', 'false');
    expect(within(byId['Ran pnpm test']!).getByRole('button', { name: /Ran/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getAllByText(/3 tests failed/).length).toBeGreaterThanOrEqual(1); // the output, and the one-line reason under the header (IDX-392)
  });
  it('Enter and Space on a focused header open and close it', async () => {
    const { user } = renderWithIdx(<Transcript sessionId="s1" />, { state: state('s1', turn('s1')) });
    const row = workLine();
    row.focus();
    await user.keyboard('{Enter}');
    expect(row).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard(' ');
    expect(row).toHaveAttribute('aria-expanded', 'false');
  });
  it('what you opened or closed is remembered per chat under the existing ids, across a switch away and back', async () => {
    const first = renderWithIdx(<Transcript sessionId="s1" />, { state: state('s1', turn('s1')) });
    await first.user.click(workLine());
    await first.user.click(screen.getByRole('button', { name: /^Thought/ }));
    // the passing step is closed by default: open it; the failed one is open by default: close it
    await first.user.click(screen.getByRole('button', { name: /Listed files/ }));
    await first.user.click(screen.getByRole('button', { name: /(Ran|Running)[\s\S]*pnpm test/ }));
    expect(foldMemory.all('s1')).toEqual({ 'calm-work-a1': true, 'work-a1:thinking:0': true, 'tu-ok': true, 'tu-bad': false });
    first.unmount();
    // back to the chat: the same state, nothing re-opened by hand
    renderWithIdx(<Transcript sessionId="s1" />, { state: state('s1', turn('s1')) });
    expect(workLine()).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /^Thought/ })).toHaveAttribute('aria-expanded', 'true');
    expect(document.querySelector('[data-fold="work-a1:thinking:0"]')?.textContent).toContain('First thought.');
    expect(screen.getByRole('button', { name: /Listed files/ })).toHaveAttribute('aria-expanded', 'true');
    expect(screen.getByRole('button', { name: /(Ran|Running)[\s\S]*pnpm test/ })).toHaveAttribute('aria-expanded', 'false');
  });
  it('another chat with different ids keeps its own folds; the first chat\'s are not touched', async () => {
    foldMemory.set('s1', 'calm-work-a1', true);
    renderWithIdx(<Transcript sessionId="s2" />, { state: state('s2', turn('s2')) });
    expect(workLine()).toHaveAttribute('aria-expanded', 'false');
  });
  it('after a reload (nothing cached, only storage) the folds come back', async () => {
    foldMemory.set('s1', 'calm-work-a1', true);
    foldMemory.flush();
    const { resetFoldMemoryForTests } = await import('../store/foldMemory');
    resetFoldMemoryForTests();
    renderWithIdx(<Transcript sessionId="s1" />, { state: state('s1', turn('s1')) });
    expect(workLine()).toHaveAttribute('aria-expanded', 'true');
  });
  it('a live turn keeps its fold when it finishes (same id), and a step that fails while streaming opens itself inside an open block', async () => {
    const live = turn('s1').slice(0, 3); // the failed step has no result yet
    const { user, store } = renderWithIdx(<Transcript sessionId="s1" />, { state: state('s1', live, 'working') });
    const working = screen.getByRole('button', { name: /\d+ steps?/ });
    expect(working).toHaveAttribute('aria-expanded', 'false'); // a running block starts folded
    await user.click(working); // open by hand, so the fold is remembered when the turn ends
    expect(working).toHaveAttribute('aria-expanded', 'true');
    await user.click(document.querySelector<HTMLElement>('[data-work-head] button')!); // ticket 1895: a run still going keeps its own fold
    expect(screen.getByRole('button', { name: /(Ran|Running)[\s\S]*pnpm test/ })).toHaveAttribute('aria-expanded', 'false');
    act(() => store.setState((s) => ({ messages: { s1: [...s.messages.s1!, ...turn('s1').slice(3)] }, sessions: { s1: { ...s.sessions.s1!, status: 'idle' } } })));
    expect(workLine()).toHaveAttribute('aria-expanded', 'true'); // same fold, now finished
    expect(screen.getByRole('button', { name: /(Ran|Running)[\s\S]*pnpm test/ })).toHaveAttribute('aria-expanded', 'true');
  });
});
