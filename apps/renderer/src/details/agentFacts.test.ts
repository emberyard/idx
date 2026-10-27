import { describe, expect, it } from 'vitest';
import { makeMessage } from '../test/fixtures';
import { buildTimeline, type TaskPart } from '../chat/timeline';
import { agentIdentity, agentResultLine, agentResultText, isLaunchAck, type AgentItem } from './agentFacts';

const ACK = 'Async agent launched successfully.\nagentId: a1 (internal ID - do not mention to user)';
const task = (o: Partial<TaskPart> = {}): TaskPart => ({ type: 'task', taskId: 't1', toolUseId: 'toolu_A', taskType: 'local_agent', subagentType: 'general-purpose', description: 'Review tests', status: 'running', background: true, startedAt: 1000, ...o });
function agent(t: TaskPart | null, output: string, live = true): AgentItem {
  const msgs = [
    makeMessage({ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'go' }], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'tool_use', id: 'toolu_A', name: 'Agent', input: { description: 'Review tests', subagent_type: 'general-purpose', prompt: 'p' } }], ts: 2 }),
    ...(t ? [makeMessage({ id: 'task:t1', role: 'system', parts: [t], ts: 3 })] : []),
    makeMessage({ id: 'tool:toolu_A', role: 'tool', parts: [{ type: 'tool_result', id: 'toolu_A', output, isError: false }], ts: 4 }),
  ];
  const item = buildTimeline(msgs, live).find((i) => i.kind === 'agent');
  if (!item || item.kind !== 'agent') throw new Error('no agent item');
  return item;
}

describe('ticket 632: sub-agent card facts', () => {
  it('the built-in type id is shown as Agent; a real custom name stays', () => {
    expect(agentIdentity(agent(task(), ACK)).type).toBe('Agent');
    expect(agentIdentity(agent(task({ subagentType: 'code-reviewer' }), ACK)).type).toBe('code-reviewer');
    expect(agentIdentity(agent(task({ subagentType: 'Explore' }), ACK)).type).toBe('Explore');
  });
  it('knows the launch acknowledgement', () => {
    expect(isLaunchAck(ACK)).toBe(true);
    expect(isLaunchAck('Async agent launched successfully. agentId: a1')).toBe(true);
    expect(isLaunchAck('There are 2 files.')).toBe(false);
    expect(isLaunchAck(null)).toBe(false);
  });
  it('a background agent with nothing reported says it runs in the background, never the acknowledgement', () => {
    expect(agentResultLine(agent(task({ lastTool: undefined }), ACK))).toBe('Running in the background');
    expect(agentResultLine(agent(task({ summary: 'Reading src/a.ts' }), ACK))).toBe('Reading src/a.ts');
  });
  it('a finished agent whose only output is the acknowledgement shows no result line; a real report still shows', () => {
    expect(agentResultLine(agent(task({ status: 'completed' }), ACK, false))).toBeNull();
    expect(agentResultLine(agent(task({ status: 'completed', summary: 'Found 3 flaky tests' }), ACK, false))).toBe('Found 3 flaky tests');
    expect(agentResultLine(agent(task({ status: 'completed' }), 'All tests pass.', false))).toBe('All tests pass.');
  });
  it('ticket 639: the Details result is the real report, never the acknowledgement; nothing until there is one', () => {
    expect(agentResultText(agent(task(), ACK))).toBeNull();
    expect(agentResultText(agent(task({ summary: 'Reading src/a.ts' }), ACK))).toBeNull();
    expect(agentResultText(agent(task({ status: 'completed' }), ACK, false))).toBeNull();
    expect(agentResultText(agent(task({ status: 'completed', summary: 'Found 3 flaky tests' }), ACK, false))).toBe('Found 3 flaky tests');
    expect(agentResultText(agent(task({ status: 'completed' }), 'All tests pass.\nDetails below.', false))).toBe('All tests pass.\nDetails below.');
  });
});
