import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { BACKGROUND_JOBS } from '@idx/protocol/config';
import type { Message } from '../host/rpc';
import { renderWithIdx } from '../test/render';
import { NoticeRow } from './AgentActivity';
import type { NoticePart, TaskPart } from './timeline';

// IDX-1599 points 1, 2, 4: a background job's end is a step row with a TRUE result mark, its command is plain text (never Markdown),
// and the script is shown once, under "What ran".
const SCRIPT = 'cd /repo && pnpm check:pr --no-fetch\n# delegation after questions block\nfor i in 1 2; do echo "$i"; done';
const task = (over: Partial<TaskPart> = {}): TaskPart => ({ type: 'task', taskId: 'j1', taskType: 'local_bash', description: SCRIPT, status: 'completed', background: true, startedAt: 1000, endedAt: 4000, detached: true, exitUnknown: true, ...over }) as TaskPart;
const ended = (detail: string, over: Partial<NoticePart> = {}): NoticePart => ({ type: 'notice', kind: 'task_done', taskId: 'j1', title: BACKGROUND_JOBS.copy.ended('pnpm check:pr'), tone: 'info', detail, ...over });
const msgs = (t: TaskPart): Message[] => [{ id: 'm1', sessionId: 's1', role: 'assistant', ts: 1, parts: [t] } as Message];
const render = (part: NoticePart, t: TaskPart = task()) => renderWithIdx(<NoticeRow part={part} id="n1" sessionId="s1" />, { state: { messages: { s1: msgs(t) } } });

describe('IDX-1599 a job end reads its true result', () => {
  it('"exit code is not known" with FAILED / EXIT 1 in its own last lines = failed (red cross, never a tick)', () => {
    const { container } = render(ended(`${BACKGROUND_JOBS.copy.endedDetail} ${BACKGROUND_JOBS.survive.copy.lastOutput(['PASS README', 'FAILED (3) total 614.6s', 'Command failed with exit code 1', 'EXIT 1'])}`));
    expect(container.querySelector('[data-job-end]')).toHaveAttribute('data-job-end', 'failed');
    expect(container.querySelector('[data-result-mark="failed"]')).not.toBeNull();
    expect(container.querySelector('[data-result-mark="passed"]')).toBeNull();
    expect(container.querySelector('[data-failed]')).toHaveTextContent('Failed · exit code 1');
  });
  it('nothing to read = not known: hollow mark and the words, never a tick', () => {
    const { container } = render(ended(BACKGROUND_JOBS.copy.endedDetail));
    expect(container.querySelector('[data-job-end]')).toHaveAttribute('data-job-end', 'unknown');
    expect(container.querySelector('[data-result-mark="unknown"]')).not.toBeNull();
    expect(container.querySelector('[data-result-words]')).toHaveTextContent('result not known');
    expect(container.querySelector('[data-result-mark="passed"]')).toBeNull();
  });
  it('a command the CLI reports as finished with exit code 0 passed', () => {
    const { container } = render({ ...ended('Background command "x" completed (exit code 0)'), title: 'Background task finished' }, task({ exitUnknown: false }));
    expect(container.querySelector('[data-job-end]')).toHaveAttribute('data-job-end', 'passed');
  });
});

describe('IDX-1599 a command is never drawn as Markdown, and shows once', () => {
  it('the row is a plain name; opened it holds What ran / Result / Last lines, the script once in a pre, "#" stays a comment', async () => {
    const { container, user } = render(ended(`${BACKGROUND_JOBS.copy.endedDetail} ${BACKGROUND_JOBS.survive.copy.lastOutput(['ok'])}`));
    expect(container.querySelector('[data-step-label]')).toHaveTextContent('Ran a background task');
    expect(container.textContent).not.toContain('delegation after questions block');
    await user.click(screen.getByRole('button'));
    expect(container.querySelector('[data-part="what-ran"] pre')?.textContent).toBe(SCRIPT);
    expect(container.querySelector('h1, h2, h3, h4')).toBeNull();
    expect(container.querySelectorAll('[data-part="what-ran"]')).toHaveLength(1);
    expect(container.querySelector('[data-part="result"]')).not.toBeNull();
    expect(container.querySelector('[data-part="last-lines"] pre')?.textContent).toBe('ok');
    expect(container.textContent!.split('delegation after questions block')).toHaveLength(2);
  });
  it('a stopped shell job (long command as its note) is not markdown either', async () => {
    const { container, user } = render({ ...ended(SCRIPT), title: 'Background task stopped' });
    await user.click(screen.getByRole('button'));
    expect(container.querySelector('[data-background-reply]')).toBeNull();
    expect(container.querySelector('h1, h2, h3, h4, a')).toBeNull();
    expect(container.textContent!.split('delegation after questions block')).toHaveLength(2); // the script shows once
  });
});

describe('IDX-1605 a stopped job names itself and says when a restart stopped it', () => {
  const stopped = (detail: string) => ({ type: 'notice', kind: 'task_done', taskId: 'jx', title: 'Background job stopped', tone: 'info', detail }) as NoticePart;
  it('a command that starts with variables or flags still names the job (quiet text), never an echo fragment', () => {
    const t = task({ taskId: 'jx', status: 'stopped', description: '"$HOME/bin/gate.sh" --all' });
    const { container } = renderWithIdx(<NoticeRow part={stopped(`${BACKGROUND_JOBS.copy.endedDetail}`)} id="n2" sessionId="s1" />, { state: { messages: { s1: msgs(t) } } });
    expect(container.querySelector('[data-tool-summary]')).toHaveTextContent('gate');
  });
  it('a job the restart stopped says so', () => {
    const t = task({ taskId: 'jx', status: 'stopped', error: 'IDX restarted', description: 'sleep 600' });
    const { container } = renderWithIdx(<NoticeRow part={stopped(`${BACKGROUND_JOBS.copy.endedDetail}`)} id="n3" sessionId="s1" />, { state: { messages: { s1: msgs(t) } } });
    expect(container.querySelector('[data-result-words]')).toHaveTextContent('stopped by restart');
  });
});
