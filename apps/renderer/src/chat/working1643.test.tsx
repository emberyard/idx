import { STEP_ROWS } from '#config';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { idleBehindLine } from '../agentruns/roster';
import { StatusLine } from '../composer/StatusLine';
import type { Message } from '../host/rpc';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { LiveStatusLine } from './LiveStatusLine';
import { Transcript } from './Transcript';
import { buildTimeline } from './timeline';

const T = Date.now() - 40_000;
const msg = (id: string, role: Message['role'], parts: unknown[], ts: number): Message => makeMessage({ id, sessionId: 's1', role, parts: parts as never, ts });
const thought = (ts = T + 1000) => msg('a-th', 'assistant', [{ type: 'thinking', text: 'checking the window' }], ts);
const state = (status: 'working' | 'idle', messages: Message[]) => ({
  activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, windowProjectIds: ['p1'], connection: 'open' as const,
  projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/work/site' }) },
  sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status, providerSessionId: 'prov', profileId: 'acc1' }) },
  profiles: [makeProfile({ id: 'acc1', label: 'Main', provider: 'claude' })], messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } },
});

describe('IDX-1643 (1) a working chat always says what it is doing', () => {
  const messages = [msg('u1', 'user', [textPart('go')], T), thought()];
  it('a turn with only a thought shows Thinking with a clock and no empty fold', () => {
    renderWithIdx(<Transcript sessionId="s1" />, { state: state('working', messages) as never });
    const line = screen.getByTestId('live-status');
    expect(line).toHaveTextContent('Thinking');
    expect(line.querySelector('[data-live-clock]')?.textContent).toMatch(/\d/);
    // A fold button with nothing beside its chevron is never drawn.
    expect(document.querySelector('[data-work-row]')).toBeNull();
  });
  it('no status line while truly idle with nothing live', () => {
    renderWithIdx(<><LiveStatusLine sessionId="s1" items={buildTimeline(messages, false)} /><StatusLine sessionId="s1" /></>, { state: state('idle', messages) as never });
    expect(screen.queryByTestId('live-status')).toBeNull();
    expect(screen.queryByTestId('status-line')).toBeNull();
  });
});

describe('IDX-1643 (2) the reply ended, helpers and jobs still run', () => {
  const task = (id: string, type: string, extra: Record<string, unknown> = {}) => msg(`task:${id}`, 'system', [{ type: 'task', taskId: id, taskType: type, description: `Task ${id}`, status: 'running', background: true, startedAt: T, ...extra }], T + 2000);
  const messages = [msg('u1', 'user', [textPart('go')], T), msg('a1', 'assistant', [{ type: 'text', text: 'ok' }], T + 1000), task('h1', 'local_agent', { description: 'Reading the logs' }), task('j1', 'local_bash'), task('j2', 'local_bash')];
  it('one calm line names the helper and the jobs, and does not need you', async () => {
    renderWithIdx(<StatusLine sessionId="s1" />, { client: createFakeHost({}), state: state('idle', messages) as never });
    const line = await screen.findByTestId('status-line');
    await waitFor(() => expect(line.textContent).toContain('Helper: Reading the logs'));
    // ticket 1796: the jobs are the header chip's; this line no longer counts them.
    expect(line.textContent).not.toMatch(/background job/);
    expect(line.textContent).not.toMatch(/needs? you/);
    expect(line.querySelector('.text-attn-text')).toBeNull();
  });
  it('ticket 1796: jobs alone draw no card above the box', async () => {
    const jobsOnly = [msg('u1', 'user', [textPart('go')], T), msg('a1', 'assistant', [{ type: 'text', text: 'ok' }], T + 1000), task('j1', 'local_bash'), task('j2', 'local_bash')];
    renderWithIdx(<StatusLine sessionId="s1" />, { client: createFakeHost({}), state: state('idle', jobsOnly) as never });
    await new Promise((r) => setTimeout(r, 30));
    expect(screen.queryByTestId('status-line')).toBeNull();
  });
  it('the words: no helper step named falls back to a count', () => {
    expect(idleBehindLine([], { helpers: 2, jobs: 1 })).toBe(`${STEP_ROWS.status.behindHelpers(2)} · ${STEP_ROWS.status.behindJobs(1)}`);
    expect(idleBehindLine([{ state: 'working', line: 'Reading the logs', title: 'x' }], { helpers: 2, jobs: 0 })).toBe('Helper: Reading the logs +1 more');
    expect(idleBehindLine([], { helpers: 0, jobs: 0 })).toBeNull();
  });
});

describe('IDX-1643 (3) a turn the app started by itself is marked', () => {
  it('a live reply after a finished turn, with no prompt of its own, says Continued on its own', () => {
    const messages = [
      msg('u1', 'user', [textPart('go')], T), msg('a1', 'assistant', [{ type: 'text', text: 'started a job' }], T + 1000),
      msg('w1', 'system', [{ type: 'worked', durationMs: 1000 }], T + 1500),
      msg('t1', 'system', [{ type: 'task', taskId: 'j1', taskType: 'local_bash', description: 'job', status: 'completed', background: true, startedAt: T, endedAt: T + 3000 }], T + 3000),
      thought(T + 4000),
    ];
    renderWithIdx(<Transcript sessionId="s1" />, { state: state('working', messages) as never });
    expect(document.querySelector('[data-turn-self]')?.textContent).toBe('Continued on its own');
  });
});
