import { describe, expect, it } from 'vitest';
import type { Message } from '@idx/protocol/schemas';
import { autoContinueOn, classifyInterrupted, mayAutoContinue, transcriptTail } from './restart-resume.js';

const NOW = 1_000_000_000;
const msg = (id: string, role: Message['role'], parts: Message['parts']): Message => ({ id, sessionId: 's', role, parts, ts: NOW });
const text = (t: string): Message['parts'] => [{ type: 'text', text: t }];
const call = (id: string): Message['parts'] => [{ type: 'tool_use', id, name: 'Bash', input: {} }];
const result = (id: string): Message['parts'] => [{ type: 'tool_result', id, output: 'ok', isError: false }];

describe('IDX-422 transcriptTail', () => {
  it('a finished reply, a notice, and state-only rows are complete', () => {
    expect(transcriptTail([msg('1', 'user', text('hi')), msg('2', 'assistant', text('done'))])).toBe('complete');
    expect(transcriptTail([msg('1', 'user', text('hi')), msg('2', 'system', [{ type: 'notice', kind: 'stopped', title: 'Stopped by you' }])])).toBe('complete');
    expect(transcriptTail([msg('1', 'user', text('hi')), msg('2', 'assistant', text('done')), msg('3', 'assistant', [{ type: 'worked', durationMs: 5, toolCount: 1 }])])).toBe('complete');
  });
  it('a prompt with no reply, and a tool call with no result, are cut off', () => {
    expect(transcriptTail([msg('1', 'user', text('hi'))])).toBe('user-unanswered');
    expect(transcriptTail([msg('1', 'user', text('hi')), msg('2', 'assistant', call('t1'))])).toBe('tool-pending');
    expect(transcriptTail([msg('1', 'user', text('hi')), msg('2', 'assistant', call('t1')), msg('3', 'user', result('t1'))])).toBe('tool-pending'); // the result went in, the next step never came
    expect(transcriptTail([msg('1', 'user', text('hi')), msg('2', 'assistant', [...call('t1'), ...text('ok')]), msg('3', 'user', result('t1')), msg('4', 'assistant', text('all done'))])).toBe('complete');
  });
  it('queued messages and sub-agent steps do not decide', () => {
    expect(transcriptTail([msg('1', 'user', text('hi')), msg('2', 'assistant', text('done')), { ...msg('3', 'user', text('later')), queued: true }])).toBe('complete');
    expect(transcriptTail([msg('1', 'user', text('hi')), msg('2', 'assistant', text('done')), { ...msg('3', 'assistant', call('x')), parentToolUseId: 'agent' }])).toBe('complete');
    expect(transcriptTail([])).toBe('empty');
  });
});

describe('IDX-422 classifyInterrupted', () => {
  const base = { kind: 'claude' as const, archived: false, lastEventAt: NOW - 60_000 };
  it('by the status written at the last transition', () => {
    expect(classifyInterrupted({ session: { ...base, status: 'working' }, pendingPermissions: 0, tail: 'complete', now: NOW })).toBe('working');
    expect(classifyInterrupted({ session: { ...base, status: 'needs_you' }, pendingPermissions: 1, tail: 'complete', now: NOW })).toBe('waiting');
    expect(classifyInterrupted({ session: { ...base, status: 'needs_you' }, pendingPermissions: 0, tail: 'complete', now: NOW })).toBeNull();
    expect(classifyInterrupted({ session: { ...base, status: 'idle' }, pendingPermissions: 0, tail: 'complete', now: NOW })).toBeNull();
  });
  it('by the transcript when the status was not written in time, but only a recent chat', () => {
    expect(classifyInterrupted({ session: { ...base, status: 'idle' }, pendingPermissions: 0, tail: 'tool-pending', now: NOW })).toBe('working');
    expect(classifyInterrupted({ session: { ...base, status: 'done' }, pendingPermissions: 0, tail: 'user-unanswered', now: NOW })).toBe('working');
    expect(classifyInterrupted({ session: { ...base, status: 'idle', lastEventAt: NOW - 7 * 3_600_000 }, pendingPermissions: 0, tail: 'tool-pending', now: NOW })).toBeNull();
    expect(classifyInterrupted({ session: { ...base, status: 'error' }, pendingPermissions: 0, tail: 'tool-pending', now: NOW })).toBeNull();
  });
  it('never a shell or an archived chat', () => {
    expect(classifyInterrupted({ session: { ...base, kind: 'shell', status: 'working' }, pendingPermissions: 0, tail: 'complete', now: NOW })).toBeNull();
    expect(classifyInterrupted({ session: { ...base, archived: true, status: 'working' }, pendingPermissions: 0, tail: 'complete', now: NOW })).toBeNull();
  });
});

describe('IDX-422 auto-continue rules', () => {
  const working = { at: 1, was: 'working' as const };
  it('off by default; a project choice beats the setting', () => {
    expect(autoContinueOn({}, 'p')).toBe(false);
    expect(autoContinueOn({ autoContinueInterrupted: true }, 'p')).toBe(true);
    expect(autoContinueOn({ autoContinueInterrupted: true, autoContinueByProject: { p: false } }, 'p')).toBe(false);
    expect(autoContinueOn({ autoContinueByProject: { p: true } }, 'p')).toBe(true);
  });
  it('only a chat that was WORKING; a waiting chat is never continued by the app', () => {
    expect(mayAutoContinue({ settings: { autoContinueInterrupted: true }, session: { projectId: 'p', restartInterrupt: working } })).toBe(true);
    expect(mayAutoContinue({ settings: { autoContinueInterrupted: true }, session: { projectId: 'p', restartInterrupt: { at: 1, was: 'waiting' } } })).toBe(false);
    expect(mayAutoContinue({ settings: { autoContinueInterrupted: true }, session: { projectId: 'p' } })).toBe(false);
    expect(mayAutoContinue({ settings: {}, session: { projectId: 'p', restartInterrupt: working } })).toBe(false);
  });
  it('a Bypass or Auto chat needs its project explicitly On (the global switch is not enough)', () => {
    for (const mode of ['bypass', 'auto'] as const) {
      expect(mayAutoContinue({ settings: { autoContinueInterrupted: true }, session: { projectId: 'p', permissionMode: mode, restartInterrupt: working } })).toBe(false);
      expect(mayAutoContinue({ settings: { autoContinueByProject: { p: true } }, session: { projectId: 'p', permissionMode: mode, restartInterrupt: working } })).toBe(true);
    }
    expect(mayAutoContinue({ settings: { autoContinueInterrupted: true }, session: { projectId: 'p', permissionMode: 'ask', restartInterrupt: working } })).toBe(true);
  });
});
