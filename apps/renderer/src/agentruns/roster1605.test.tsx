import { AGENT_RUNS } from '#config';
import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Message, OrchBoard } from '../host/rpc';
import { StatusLine } from '../composer/StatusLine';
import { WorkTab } from '../info/WorkTab';
import { jobTitle } from '../chat/jobs';
import { createFakeHost } from '../test/fakeHost';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { type RosterEntry, drawnCounts, oneRowPerHelper, rosterCounts, rosterLine } from './roster';
import { runOf } from './runs';
import type { AgentItem } from '../details/agentFacts';

const MIN = 60_000;
const NOW = Date.now();

describe('IDX-1605 (a) every helper that is drawn is counted, by kind', () => {
  const entry = (taskId: string): RosterEntry => ({ state: 'working', flag: null, kind: 'run', run: { item: { task: { taskId } } } } as unknown as RosterEntry);
  it('a helper the roster does not list still counts, and the jobs under every helper are the jobs', () => {
    const model = { groups: [{ worker: { id: 'a' }, jobs: [1] }, { worker: { id: 'b' }, jobs: [1] }, { worker: { id: 'c' }, jobs: [1] }], other: [] };
    const d = drawnCounts([entry('a')], model);
    expect(d).toEqual({ extraHelpers: 2, jobs: 3 });
    const c = rosterCounts([entry('a')], d.jobs, d.extraHelpers);
    expect(c.helpers).toBe(3);
    expect(c.total).toBe(3);
    expect(rosterLine(c)).toBe('3 helpers working · 3 background jobs');
  });
  it('the Work header, the status line and the panel agree for that mix', async () => {
    const task = (id: string, extra: Record<string, unknown>) => makeMessage({ id: `task:${id}`, role: 'system', ts: 3, parts: [{ type: 'task', taskId: id, taskType: 'local_agent', description: `Helper ${id}`, status: 'running', background: true, startedAt: NOW - 5 * MIN, ...extra }] as never });
    const messages: Message[] = [
      makeMessage({ id: 'u1', role: 'user', ts: 1, parts: [textPart('go')] }),
      // Three running helpers; none has its Agent call in the loaded thread, and each has one job.
      task('h1', {}), task('h2', {}), task('h3', {}),
      ...['h1', 'h2', 'h3'].map((h, n) => makeMessage({ id: `task:j${n}`, role: 'system', ts: 4, parts: [{ type: 'task', taskId: `j${n}`, taskType: 'local_bash', description: `sleep ${n}`, status: 'running', background: true, startedAt: NOW - MIN, parentTaskId: h }] as never })),
    ].map((m) => ({ ...m, sessionId: 's1' })) as Message[];
    const state = {
      activeProjectId: 'p1', activeSessionByProject: { p1: 's1' }, windowProjectIds: ['p1'],
      projects: { p1: makeProject({ id: 'p1', name: 'site', kind: 'repo', path: '/Users/r/site' }) },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', status: 'working', providerSessionId: 'prov', profileId: 'acc1' }) },
      profiles: [makeProfile({ id: 'acc1', label: 'Main', provider: 'claude' })], messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } },
    };
    const client = createFakeHost({ 'orchestration.board': () => ({ mainId: 's1', perMain: 4, rows: [], tokens: null, leadOn: true, via: 'tools', cannot: null, child: false }) as OrchBoard });
    renderWithIdx(<><StatusLine sessionId="s1" /><WorkTab sessionId="s1" projectId="p1" /></>, { client, state: state as never });
    await waitFor(() => expect(document.querySelector('[data-info-background]')).not.toBeNull());
    const header = document.querySelector('[data-info-background]')!.textContent;
    // ticket 2034: the background tasks are Overview's, so the Helpers head counts helpers alone.
    expect(header).toBe('3 helpers working');
    expect(screen.getByTestId('status-line').querySelector('[data-roster-line]')!.textContent).toBe('3 helpers working'); // ticket 1796: jobs are the header chip's
  });
});

describe('IDX-1605 (b) one helper, one row; a run cut by a restart is never Done', () => {
  const run = (key: string, state: 'working' | 'stopped', startedAt: number | null, endedAt?: number): RosterEntry => ({
    key, kind: 'run', state, flag: null, title: 'Check the audit', startedAt, run: { item: { task: { subagentType: 'Explore', endedAt } } },
  }) as unknown as RosterEntry;
  it('the resumed helper keeps its running row; the row it was cut from is dropped', () => {
    const rows = oneRowPerHelper([run('new', 'working', 2000), run('old', 'stopped', 100, 1000)]);
    expect(rows.map((r) => r.key)).toEqual(['new']);
  });
  it('two helpers that both run, or a stopped one with nothing resumed, are both kept', () => {
    expect(oneRowPerHelper([run('a', 'working', 2000), run('b', 'working', 3000)])).toHaveLength(2);
    expect(oneRowPerHelper([run('old', 'stopped', 100, 1000)])).toHaveLength(1);
  });
  it('a helper the restart stopped reads "Stopped by restart", never Done', () => {
    const item = {
      kind: 'agent', id: 'agent-x', live: false,
      call: { id: 'x', name: 'Agent', input: { description: 'Check the audit', subagent_type: 'Explore' }, output: 'ok', isError: false },
      task: { type: 'task', taskId: 'k', taskType: 'local_agent', description: 'Check the audit', status: 'stopped', background: true, startedAt: 1, endedAt: 2, error: AGENT_RUNS.restartReason },
      steps: [],
    } as unknown as AgentItem;
    const r = runOf(item, 10);
    expect(r.state).toBe('stopped');
    expect(r.word).toBe('Stopped by restart');
  });
});

describe('IDX-1605 (d) a job is never named by a trailing echo or a redirect fragment', () => {
  const task = (description: string) => ({ type: 'task', taskId: 't', taskType: 'local_bash', description, status: 'running', background: true, startedAt: 1 }) as never;
  it('echo GATE_EXIT=$? and cat > file read as the plain job name', () => {
    expect(jobTitle(task('echo GATE_EXIT=$?'), [])).toBe('Background task');
    expect(jobTitle(task('cat > refetch.py'), [])).toBe('Background task');
    expect(jobTitle(task('python3 pull2.py --all'), [])).toBe('pull2 · all');
  });
});
