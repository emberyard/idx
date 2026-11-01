import { screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { LABS, WORKFLOW_ROWS } from '#config';
import { makeMessage, makeSession } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { useLabsStore } from '../store/labs';
import { workflowSummary, workflowTasks, WorkflowRows } from './WorkflowRows';

const C = WORKFLOW_ROWS.copy;
afterEach(() => useLabsStore.setState({ snapshot: null, load: 'loading' }));

const task = (over: Record<string, unknown> = {}) => ({
  type: 'task' as const, taskId: 'wf1', taskType: 'local_workflow', description: 'review-changes', status: 'running' as const, background: true, startedAt: 1000, ...over,
});
const msg = (id: string, t: ReturnType<typeof task>) => makeMessage({ id, role: 'system', ts: 1, parts: [t] });
const stateWith = (...msgs: ReturnType<typeof msg>[]) => ({ sessions: { s1: makeSession({ id: 's1' }) }, messages: { s1: msgs } });

describe('IDX-237 workflow rows', () => {
  it('is not a Labs row, shows even when a snapshot says Off, and hides when there is no workflow', () => {
    expect(LABS.features.find((f) => f.id === WORKFLOW_ROWS.labId)).toBeUndefined();
    useLabsStore.setState({ snapshot: { features: [{ id: WORKFLOW_ROWS.labId, name: 'Workflow rows', what: 'w', writes: 'w', since: '0.1.60', ships: 'off', limited: { kind: 'projects' }, state: 'off', projects: [], cap: null }] }, load: 'ready' });
    const a = renderWithIdx(<WorkflowRows sessionId="s1" />, { state: stateWith(msg('task:wf1', task())) });
    expect(a.container.querySelector('[data-testid="workflow-rows"]')).not.toBeNull();
    const b = renderWithIdx(<WorkflowRows sessionId="s1" />, { state: stateWith(msg('task:b', task({ taskId: 'b1', taskType: 'local_agent' }))) });
    expect(b.container.querySelector('[data-testid="workflow-rows"]')).toBeNull();
  });
  it('shows one collapsed row; opening lists phases and says what is not reported', async () => {
    const wf = { name: 'review-changes', phases: [{ title: 'Review' }, { title: 'Verify' }], transcriptDir: '/tmp/t/wf1' };
    const { user, container } = renderWithIdx(<WorkflowRows sessionId="s1" />, { state: stateWith(msg('task:wf1', task({ workflow: wf, tokens: 1500, toolUses: 4 }))) });
    expect(container.querySelectorAll('[data-workflow-row]')).toHaveLength(1);
    expect(container.querySelector('[data-workflow-details]')).toBeNull();
    expect(screen.getByText('review-changes')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: C.expand('review-changes') }));
    expect(container.querySelector('[data-workflow-phases]')!.textContent).toContain('Review');
    for (const k of ['current', 'agents', 'cost']) expect(container.querySelector(`[data-workflow-${k}]`)!.textContent).toContain(C.unknown);
    expect(screen.getByRole('button', { name: C.transcripts })).toBeInTheDocument();
  });
  it('without a transcripts folder or phases it says so instead of inventing', async () => {
    const { user, container } = renderWithIdx(<WorkflowRows sessionId="s1" />, { state: stateWith(msg('task:wf1', task())) });
    await user.click(screen.getByRole('button', { name: C.expand('review-changes') }));
    expect(container.textContent).toContain(C.noPhases);
    expect(container.textContent).toContain(C.transcriptsUnknown);
  });
});

describe('IDX-237 workflow model', () => {
  it('one entry per task id, newest state first; other task types are left out', () => {
    const rows = workflowTasks([msg('task:wf1', task()), msg('task:x', task({ taskId: 'x', taskType: 'local_bash' })), msg('task:wf1', task({ status: 'completed' }))]);
    expect(rows.map((t) => [t.taskId, t.status])).toEqual([['wf1', 'completed']]);
  });
  it('the summary leaves out what was not reported (never 0)', () => {
    expect(workflowSummary(task({ status: 'completed', durationMs: 65_000 }) as never, 5)).toBe(`${C.state.completed} · 1m 5s`);
    expect(workflowSummary(task({ tokens: 0, toolUses: 1 }) as never, 1000)).toContain(C.steps(1));
    expect(workflowSummary(task() as never, 1000)).not.toContain('token');
  });
});
