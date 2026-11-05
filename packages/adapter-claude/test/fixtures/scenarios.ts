import type { UUID } from 'node:crypto';
import type { Fixture } from '../fake-transport.js';
import { assistant, emit, errorResult, init, replay, result, streamText, toolResult } from './builders.js';

const v = '0.3.296' as const;
const editInput = { file_path: '/tmp/proj/a.ts', old_string: 'a', new_string: 'b\nc' };

export const idleOnly = (): Fixture => ({ name: 'idle-only', sdkVersion: v, steps: [{ kind: 'awaitInput' }] });

export const helloTurn = (replayUuid?: UUID): Fixture => ({ name: 'hello-turn', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(replay('hi', replayUuid)),
  ...streamText('msg_1', 'Hel').map(emit),
  emit(assistant('msg_1', { type: 'text', text: 'Hello.' })), emit(result()), { kind: 'awaitInput' },
] });

export const editWithPermission = (): Fixture => ({ name: 'edit-with-permission', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(replay('change a to b')),
  emit(assistant('msg_1', { type: 'text', text: 'I will edit the file.' })),
  emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_1', name: 'Edit', input: editInput })),
  { kind: 'permission', toolName: 'Edit', input: editInput, options: { toolUseID: 'toolu_1', requestId: 'req_1', title: 'Claude wants to edit a.ts',
    suggestions: [{ type: 'addRules', rules: [{ toolName: 'Edit' }], behavior: 'allow', destination: 'session' }] } },
  emit(toolResult('toolu_1', 'ok', { toolUseResult: { filePath: '/tmp/proj/a.ts', structuredPatch: [{ oldStart: 1, oldLines: 1, newStart: 1, newLines: 2, lines: ['-a', '+b', '+c'] }] } })),
  emit(assistant('msg_2', { type: 'text', text: 'Done.' })), emit(result()), { kind: 'awaitInput' },
] });

export const askingQuestion = (): Fixture => ({ name: 'asking-question', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(assistant('msg_1', { type: 'text', text: 'Which database should I use?' })), emit(result()), { kind: 'awaitInput' },
] });

export const failingTurn = (): Fixture => ({ name: 'failing-turn', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(errorResult(['API overloaded'])), { kind: 'awaitInput' },
] });

/** IDX-947: Claude's reply carries `error: 'authentication_failed'` (the sign-in expired) and the turn ends as an error. */
export const expiredSignIn = (): Fixture => ({ name: 'expired-sign-in', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(assistant('msg_e', { type: 'text', text: 'Failed to authenticate' }, { error: 'authentication_failed' })), emit(errorResult(['x'])), { kind: 'awaitInput' },
] });

export const crashMidTurn = (): Fixture => ({ name: 'crash-mid-turn', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), { kind: 'crash', error: 'Claude Code process exited with code 1' },
] });

export const interruptible = (): Fixture => ({ name: 'interruptible', sdkVersion: v, steps: [
  { kind: 'awaitInput' }, emit(init()), emit(assistant('msg_1', { type: 'tool_use', id: 'toolu_9', name: 'Bash', input: { command: 'sleep 100' } })),
  { kind: 'awaitInterrupt' }, emit(result()), { kind: 'awaitInput' },
  emit(assistant('msg_2', { type: 'text', text: 'Redirected.' })), emit(result()), { kind: 'awaitInput' },
] });
