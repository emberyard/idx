import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { TranscriptMapper, type MapperEvent } from '../src/mapper.js';
import { mergeWorkflow, parseWorkflowPhases, workflowFromInput, workflowFromResult } from '../src/workflow.js';
import { assistant, SID, toolResult } from './fixtures/builders.js';

/**
 * IDX-237. No live capture of a Workflow run exists yet: the shapes below follow the SDK 0.3.314 types (WorkflowInput / WorkflowOutput,
 * task_started.workflow_name). When a real capture exists, replace these with it.
 */
const SCRIPT = `export const meta = {
  name: 'review-changes',
  description: 'Review it',
  phases: [{ title: 'Review', detail: 'Each dimension' }, { title: "Verify" }, { title: 'It\\'s done' }],
}
const x = [1, 2]`;
const mk = () => new TranscriptMapper('idx-s1', () => 42);
const sys = (subtype: string, extra: Record<string, unknown>): SDKMessage =>
  ({ type: 'system', subtype, uuid: '00000000-0000-4000-8000-0000000000bb', session_id: SID, ...extra }) as unknown as SDKMessage;
const tasks = (evs: MapperEvent[]) => evs.flatMap((e) => (e.kind === 'task' ? [e.part] : []));
const call = assistant('m1', { type: 'tool_use', id: 'toolu_wf', name: 'Workflow', input: { script: SCRIPT } });
const started = sys('task_started', { task_id: 'wf1', tool_use_id: 'toolu_wf', task_type: 'local_workflow', workflow_name: 'review-changes', description: 'review-changes', run_id: 'run-1' });
const result = toolResult('toolu_wf', 'Workflow launched', { toolUseResult: { status: 'async_launched', taskId: 'wf1', taskType: 'local_workflow', workflowName: 'review-changes', runId: 'run-1', transcriptDir: '/tmp/t/wf1', scriptPath: '/tmp/t/wf1.js' } });

describe('IDX-237 parseWorkflowPhases', () => {
  it('reads titles and details from the meta literal, quotes and escapes respected', () => {
    expect(parseWorkflowPhases(SCRIPT)).toEqual([{ title: 'Review', detail: 'Each dimension' }, { title: 'Verify' }, { title: "It's done" }]);
  });
  it('returns nothing (never a guess) when there are no phases or no script', () => {
    expect(parseWorkflowPhases('export const meta = { name: "x" }')).toEqual([]);
    expect(parseWorkflowPhases(undefined)).toEqual([]);
    expect(parseWorkflowPhases(42)).toEqual([]);
  });
  it('caps the phase count', () => {
    const many = `meta = { phases: [${Array.from({ length: 50 }, (_, i) => `{ title: 'P${i}' }`).join(',')}] }`;
    expect(parseWorkflowPhases(many)).toHaveLength(20);
  });
});

describe('IDX-237 workflow facts', () => {
  it('takes the name from the input (name wins over meta.name) and leaves it out when absent', () => {
    expect(workflowFromInput({ name: 'spec' })).toEqual({ name: 'spec' });
    expect(workflowFromInput({ script: SCRIPT }).name).toBe('review-changes');
    expect(workflowFromInput({ script: 'x' })).toEqual({});
    expect(workflowFromInput(null)).toEqual({});
  });
  it('reads only a local launch result with a task id', () => {
    expect(workflowFromResult({ taskId: 't', runId: 'r', transcriptDir: '/d' })).toEqual({ taskId: 't', facts: { runId: 'r', transcriptDir: '/d' } });
    expect(workflowFromResult({ taskId: 't', taskType: 'remote_agent' })).toBeUndefined();
    expect(workflowFromResult({ status: 'async_launched' })).toBeUndefined();
    expect(workflowFromResult('text')).toBeUndefined();
  });
  it('merge: later wins, a missing field never erases', () => {
    expect(mergeWorkflow({ name: 'a', runId: 'r' }, { name: 'b', phases: undefined })).toEqual({ name: 'b', runId: 'r' });
    expect(mergeWorkflow(undefined, undefined)).toBeUndefined();
  });
});

describe('IDX-237 mapper', () => {
  it('start, then result: one task row ends with name, run id, phases, folder and script', () => {
    const m = mk();
    const evs = [call, started, sys('task_progress', { task_id: 'wf1', description: 'x', usage: { total_tokens: 900, tool_uses: 4, duration_ms: 5000 } }), result].flatMap((x) => m.handle(x));
    const last = tasks(evs).at(-1)!;
    expect(last).toMatchObject({ taskId: 'wf1', taskType: 'local_workflow', status: 'running', tokens: 900, toolUses: 4 });
    expect(last.workflow).toEqual({
      name: 'review-changes', runId: 'run-1', transcriptDir: '/tmp/t/wf1', scriptPath: '/tmp/t/wf1.js',
      phases: [{ title: 'Review', detail: 'Each dimension' }, { title: 'Verify' }, { title: "It's done" }],
    });
  });
  it('result before start: the facts wait for the task and are applied when it starts', () => {
    const m = mk();
    const evs = [call, result, started].flatMap((x) => m.handle(x));
    expect(tasks(evs).at(-1)!.workflow).toMatchObject({ transcriptDir: '/tmp/t/wf1', phases: expect.any(Array) });
  });
  it('a finished workflow keeps its facts through the notification', () => {
    const m = mk();
    const evs = [call, started, result, sys('task_notification', { task_id: 'wf1', status: 'completed', output_file: '/o', summary: 'done', usage: { total_tokens: 1200, tool_uses: 9, duration_ms: 9000 } })].flatMap((x) => m.handle(x));
    expect(tasks(evs).at(-1)).toMatchObject({ status: 'completed', tokens: 1200, workflow: { name: 'review-changes', transcriptDir: '/tmp/t/wf1' } });
  });
  it('a plain subagent or shell never gets workflow facts, and an error result adds none', () => {
    const m = mk();
    const evs = [sys('task_started', { task_id: 'a1', task_type: 'local_agent', description: 'x' }), assistant('m2', { type: 'tool_use', id: 'toolu_x', name: 'Workflow', input: {} }), toolResult('toolu_x', 'boom', { isError: true, toolUseResult: { taskId: 'a1' } })].flatMap((x) => m.handle(x));
    expect(tasks(evs).every((t) => t.workflow === undefined)).toBe(true);
  });
  it('with only the start event (no call, no result) the name still shows and nothing else is invented', () => {
    const evs = mk().handle(started);
    expect(tasks(evs)[0]!.workflow).toEqual({ name: 'review-changes', runId: 'run-1' });
  });
});
