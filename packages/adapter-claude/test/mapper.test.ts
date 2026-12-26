import type { SDKMessage } from '@anthropic-ai/claude-agent-sdk';
import { describe, expect, it } from 'vitest';
import { TranscriptMapper } from '../src/mapper.js';
import { assistant, commandsChanged, init, result, SID } from './fixtures/builders.js';

const mk = () => new TranscriptMapper('idx-s1', () => 42);

describe('TranscriptMapper — assistant/system/result', () => {
  it('folds per-block assistant messages sharing message.id into one upserted message', () => {
    const m = mk();
    m.handle(assistant('msg_1', { type: 'thinking', thinking: 'hmm', signature: 'sig' }));
    const evs = m.handle(assistant('msg_1', { type: 'text', text: 'Hello' }));
    expect(evs[0]).toEqual({ kind: 'message', message: { id: 'msg_1', sessionId: 'idx-s1', role: 'assistant', ts: 42, partial: true, limitRuledOut: true, parts: [{ type: 'thinking', text: 'hmm' }, { type: 'text', text: 'Hello' }] } });
    expect(evs).toContainEqual({ kind: 'assistantText', text: 'Hello' });
  });
  it('emits toolUse for tool_use blocks', () => {
    const evs = mk().handle(assistant('msg_2', { type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }));
    expect(evs).toContainEqual({ kind: 'toolUse', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } });
    expect(evs[0]).toMatchObject({ kind: 'message', message: { parts: [{ type: 'tool_use', id: 'toolu_1', name: 'Bash', input: { command: 'ls' } }] } });
  });
  it('keeps subagent frames as non-partial steps and never closes the main message for them (IDX-62)', () => {
    const m = mk();
    m.handle(assistant('msg_main', { type: 'text', text: 'working' }));
    const evs = m.handle(assistant('msg_9', { type: 'text', text: 'x' }, { parent_tool_use_id: 'toolu_parent' }));
    expect(evs).toEqual([{ kind: 'message', message: { id: 'msg_9', sessionId: 'idx-s1', role: 'assistant', ts: 42, parentToolUseId: 'toolu_parent', parts: [{ type: 'text', text: 'x' }] } }]);
    expect(m.flush()[0]).toMatchObject({ message: { id: 'msg_main', partial: false } });
  });
  it('surfaces assistant API errors', () => {
    expect(mk().handle(assistant('msg_e', { type: 'text', text: 'Auth failed' }, { error: 'authentication_failed' })))
      .toContainEqual({ kind: 'assistantError', code: 'authentication_failed' });
  });
  it('maps the init system message to InitInfo (session id capture)', () => {
    expect(mk().handle(init({ terminal_slash_commands: ['exit'], capabilities: ['interrupt_receipt_v1'] }))).toEqual([{ kind: 'init', info: {
      providerSessionId: SID, model: 'fixture-model', permissionMode: 'default', claudeCodeVersion: '2.1.296',
      slashCommands: ['compact', 'login', 'exit'], terminalSlashCommands: ['exit'], capabilities: ['interrupt_receipt_v1'], outputStyle: 'default',
    } }]);
  });
  it('passes commands_changed and result through', () => {
    const cmds = [{ name: 'review', description: 'Review', argumentHint: '' }];
    expect(mk().handle(commandsChanged(cmds))).toEqual([{ kind: 'commands', commands: cmds }]);
    const r = result();
    expect(mk().handle(r)).toEqual([{ kind: 'result', result: r }]);
  });
  it('closes the growing assistant message (partial: false) when the next message starts', () => {
    const m = mk();
    m.handle(assistant('msg_1', { type: 'text', text: 'one' }));
    const evs = m.handle(assistant('msg_2', { type: 'text', text: 'two' }));
    expect(evs[0]).toEqual({ kind: 'message', message: { id: 'msg_1', sessionId: 'idx-s1', role: 'assistant', ts: 42, partial: false, limitRuledOut: true, parts: [{ type: 'text', text: 'one' }] } });
    expect(evs[1]).toMatchObject({ kind: 'message', message: { id: 'msg_2', partial: true } });
  });
  it('closes the growing assistant message before the turn result', () => {
    const m = mk();
    m.handle(assistant('msg_1', { type: 'text', text: 'done' }));
    const r = result();
    expect(m.handle(r)).toEqual([
      { kind: 'message', message: { id: 'msg_1', sessionId: 'idx-s1', role: 'assistant', ts: 42, partial: false, limitRuledOut: true, parts: [{ type: 'text', text: 'done' }] } },
      { kind: 'result', result: r },
    ]);
  });
});

describe('ticket 1915: a reply that goes on after a tool result', () => {
  it('keeps the blocks already stored under that message id', () => {
    const m = new TranscriptMapper('idx-s1', () => 1);
    const block = (content: unknown, parent: string | null = null): SDKMessage =>
      ({ type: 'assistant', parent_tool_use_id: parent, message: { id: 'msg_1', content: [content] } }) as unknown as SDKMessage;
    const result = (id: string, parent: string | null = null): SDKMessage =>
      ({ type: 'user', parent_tool_use_id: parent, message: { content: [{ type: 'tool_result', tool_use_id: id, content: 'ok' }] } }) as unknown as SDKMessage;
    for (const parent of [null, 'toolu_agent']) {
      const events = [block({ type: 'tool_use', id: 'a', name: 'Read', input: {} }, parent), result('a', parent), block({ type: 'text', text: 'and then' }, parent)].flatMap((x) => m.handle(x));
      const last = events.flatMap((e) => (e.kind === 'message' && e.message.role === 'assistant' ? [e.message] : [])).at(-1)!;
      expect(last.parts.map((p) => p.type)).toEqual(['tool_use', 'text']);
    }
  });
});
