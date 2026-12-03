import { describe, expect, it } from 'vitest';
import { TranscriptMapper } from '../src/mapper.js';
import { assistant, replay, streamText, streamThinking, toolResult } from './fixtures/builders.js';

const mk = () => new TranscriptMapper('idx-s1', () => 7);

describe('TranscriptMapper — user + stream', () => {
  it('maps tool_result user messages to tool messages plus toolResult with tool_use_result', () => {
    const patch = { structuredPatch: [] };
    const evs = mk().handle(toolResult('toolu_1', 'ok', { toolUseResult: patch }));
    expect(evs).toEqual([
      { kind: 'message', message: { id: 'tool:toolu_1', sessionId: 'idx-s1', role: 'tool', ts: 7, parts: [{ type: 'tool_result', id: 'toolu_1', output: 'ok', isError: false }] } },
      { kind: 'toolResult', id: 'toolu_1', isError: false, toolUseResult: patch },
    ]);
  });
  it('ticket 243: a task tool\'s structured result (TaskCreateOutput / TaskListOutput shape) is kept on the result part; other results are not', () => {
    const created = { task: { id: '7', subject: 'Write tests' } };
    const parts = (evs: ReturnType<ReturnType<typeof mk>['handle']>) => (evs[0] as { message: { parts: unknown[] } }).message.parts[0];
    expect(parts(mk().handle(toolResult('toolu_t', 'Task #7 created', { toolUseResult: created })))).toEqual({ type: 'tool_result', id: 'toolu_t', output: 'Task #7 created', isError: false, data: created });
    expect(parts(mk().handle(toolResult('toolu_l', 'list', { toolUseResult: { tasks: [{ id: '7', subject: 'x', status: 'pending', blockedBy: [] }] } })))).toHaveProperty('data');
    expect(parts(mk().handle(toolResult('toolu_p', 'ok', { toolUseResult: { structuredPatch: [] } })))).not.toHaveProperty('data');
    expect(parts(mk().handle(toolResult('toolu_big', 'x', { toolUseResult: { tasks: ['x'.repeat(9000)] } })))).not.toHaveProperty('data');
  });
  it('flags errored tool results', () => {
    expect(mk().handle(toolResult('toolu_2', 'nope', { isError: true }))).toContainEqual({ kind: 'toolResult', id: 'toolu_2', isError: true, toolUseResult: undefined });
  });
  it('turns replayed prompts into checkpoint replays', () => {
    const r = replay('hi');
    expect(mk().handle(r)).toEqual([{ kind: 'replay', uuid: r.uuid, text: 'hi' }]);
  });
  it('emits text and thinking deltas keyed by the streaming message id', () => {
    const m = mk();
    const deltas = (evs: ReturnType<typeof m.handle>) => evs.filter((e) => e.kind === 'delta');
    expect(deltas(streamText('msg_1', 'Hel').flatMap((e) => m.handle(e)))).toEqual([{ kind: 'delta', messageId: 'msg_1', part: 'text', text: 'Hel' }]);
    expect(deltas(streamThinking('msg_2', 'pondering').flatMap((e) => m.handle(e)))).toEqual([{ kind: 'delta', messageId: 'msg_2', part: 'thinking', text: 'pondering' }]);
  });
  it('keeps subagent tool results as steps under their Agent call (IDX-62)', () => {
    const evs = mk().handle({ ...toolResult('toolu_3', 'x'), parent_tool_use_id: 'toolu_parent' });
    expect(evs[0]).toMatchObject({ kind: 'message', message: { id: 'tool:toolu_3', role: 'tool', parentToolUseId: 'toolu_parent' } });
    expect(evs[1]).toMatchObject({ kind: 'toolResult', id: 'toolu_3', sub: true });
    expect(mk().handle(assistant('m', { type: 'text', text: 'x' }, { parent_tool_use_id: 'p' }))[0])
      .toMatchObject({ kind: 'message', message: { id: 'm', parentToolUseId: 'p', parts: [{ type: 'text', text: 'x' }] } });
  });
  it('closes the open assistant message before its tool result', () => {
    const m = mk();
    m.handle(assistant('msg_t', { type: 'tool_use', id: 'toolu_9', name: 'Read', input: {} }));
    const evs = m.handle(toolResult('toolu_9', 'contents'));
    expect(evs[0]).toMatchObject({ kind: 'message', message: { id: 'msg_t', partial: false } });
    expect(evs[1]).toMatchObject({ kind: 'message', message: { id: 'tool:toolu_9', role: 'tool' } });
  });
});
