import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Transcript } from './Transcript';

/** design v5: while a turn runs there is ONE sign of it: the single running line. The steps above it stay folded unless the person opens them. */
describe('a running turn has one sign', () => {
  const use = (id: string, name: string, input: unknown) => ({ type: 'tool_use' as const, id, name, input });
  const messages = [
    makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 1 }),
    makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 2, parts: [use('t1', 'Bash', { command: 'ls' }), use('t2', 'Read', { file_path: '/r/a.ts' })] }),
    makeMessage({ id: 'r1', sessionId: 's1', role: 'tool', ts: 3, parts: [{ type: 'tool_result', id: 't1', output: 'a', isError: false }] }),
  ];
  const state = { activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: 's1' }, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working' }) }, messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } } } as never;

  it('one running line, and the step list above it is folded by default', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state });
    expect(screen.getAllByTestId('live-status')).toHaveLength(1);
    const block = screen.getByRole('button', { name: /\d+ steps?/ });
    expect(block).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelectorAll('[data-tool-step]')).toHaveLength(0);
    // The block never names a running step: the line does.
    expect(block.textContent ?? '').not.toMatch(/Running|Reading/);
  });
});
