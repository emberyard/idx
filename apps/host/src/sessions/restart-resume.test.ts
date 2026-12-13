import { describe, expect, it } from 'vitest';
import { RESTART_RESUME } from '@idx/protocol/config';
import type { Message, Session } from '@idx/protocol/schemas';
import { DSH_HARNESS } from '@idx/adapter-dsh';
import { KIMI_HARNESS } from '@idx/adapter-kimi';
import { OPENCODE_HARNESS } from '@idx/adapter-opencode';
import {
  autoContinueOn, classifyInterrupted, crashLoop, heldReason, mayAutoContinue, noteLaunch, progressSince, restartAbility, restartNoteFor, lastUserTask, stoppedByUser, transcriptTail,
} from './restart-resume.js';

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
  it('IDX-1605: a turn with only a thought so far is cut off', () => {
    const thought: Message['parts'] = [{ type: 'thinking', text: 'checking the window' }];
    expect(transcriptTail([msg('1', 'user', text('hi')), msg('2', 'assistant', thought)])).toBe('thought-only');
    expect(transcriptTail([msg('1', 'user', text('hi')), msg('2', 'assistant', [...thought, ...text('done')])])).toBe('complete');
    const base = { kind: 'claude' as const, archived: false, lastEventAt: NOW - 60_000 };
    expect(classifyInterrupted({ session: { ...base, status: 'idle' }, pendingPermissions: 0, tail: 'thought-only', now: NOW })).toBe('working');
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

describe('auto-continue rules (ticket 1382: on by default)', () => {
  const working = { at: 1, was: 'working' as const };
  it('absent everywhere = on; a stored explicit Off stays off; a project choice beats the setting', () => {
    expect(autoContinueOn({}, 'p')).toBe(true);
    expect(autoContinueOn({ autoContinueInterrupted: false }, 'p')).toBe(false);
    expect(autoContinueOn({ autoContinueInterrupted: true, autoContinueByProject: { p: false } }, 'p')).toBe(false);
    expect(autoContinueOn({ autoContinueInterrupted: false, autoContinueByProject: { p: true } }, 'p')).toBe(true);
    expect(autoContinueOn({ autoContinueByProject: { q: false } }, 'p')).toBe(true);
  });
  it('only a chat that was WORKING; a waiting chat is never continued by the app', () => {
    expect(mayAutoContinue({ settings: {}, session: { projectId: 'p', restartInterrupt: working } })).toBe(true);
    expect(mayAutoContinue({ settings: {}, session: { projectId: 'p', restartInterrupt: { at: 1, was: 'waiting' } } })).toBe(false);
    expect(mayAutoContinue({ settings: {}, session: { projectId: 'p' } })).toBe(false);
    expect(mayAutoContinue({ settings: { autoContinueInterrupted: false }, session: { projectId: 'p', restartInterrupt: working } })).toBe(false);
  });
  it('Run without asking and Auto follow the same switch: no per-project opt-in; a per-project Off still wins', () => {
    for (const mode of ['bypass', 'auto', 'ask', 'plan'] as const) {
      expect(mayAutoContinue({ settings: {}, session: { projectId: 'p', permissionMode: mode, restartInterrupt: working } })).toBe(true);
      expect(mayAutoContinue({ settings: { autoContinueByProject: { p: false } }, session: { projectId: 'p', permissionMode: mode, restartInterrupt: working } })).toBe(false);
    }
  });
});

describe('safety limits (ticket 1382)', () => {
  const NOW = 10 * 86_400_000;
  const mark = { at: NOW, was: 'working' as const, last: NOW - 60_000 };
  const base = { on: true, session: { restartInterrupt: mark, lastEventAt: NOW }, now: NOW, stopped: false, appLoop: false, run: undefined, progress: false };
  it('a fresh working chat carries on; a waiting chat is never a candidate', () => {
    expect(heldReason(base)).toBeNull();
    expect(heldReason({ ...base, session: { restartInterrupt: { ...mark, was: 'waiting' }, lastEventAt: NOW } })).toBeNull();
  });
  it('switched off, stopped by the person, stale (24 h from the last activity before the restart)', () => {
    expect(heldReason({ ...base, on: false })).toBe('off');
    expect(heldReason({ ...base, stopped: true })).toBe('stopped');
    expect(RESTART_RESUME.autoContinueWindowMs).toBe(24 * 3_600_000);
    expect(heldReason({ ...base, session: { restartInterrupt: { ...mark, last: NOW - 24 * 3_600_000 }, lastEventAt: NOW } })).toBeNull();
    expect(heldReason({ ...base, session: { restartInterrupt: { ...mark, last: NOW - 24 * 3_600_000 - 1 }, lastEventAt: NOW } })).toBe('stale');
  });
  it('crash loop: more than 3 starts inside 10 minutes; older starts drop out of the window', () => {
    let l: number[] = [];
    for (let i = 0; i < 3; i++) l = noteLaunch(l, NOW + i * 60_000);
    expect(crashLoop(l)).toBe(false);
    l = noteLaunch(l, NOW + 3 * 60_000);
    expect(l).toHaveLength(4);
    expect(crashLoop(l)).toBe(true);
    expect(heldReason({ ...base, appLoop: true })).toBe('app-loop');
    expect(noteLaunch(l, NOW + 20 * 60_000)).toEqual([NOW + 20 * 60_000]);
  });
  it('the same chat carried on twice with no new reply is not carried on a third time; a new reply resets it', () => {
    expect(heldReason({ ...base, run: { n: 1, since: NOW - 5_000 } })).toBeNull();
    expect(heldReason({ ...base, run: { n: 2, since: NOW - 5_000 } })).toBe('chat-loop');
    expect(heldReason({ ...base, run: { n: 2, since: NOW - 5_000 }, progress: true })).toBeNull();
    const reply = { id: 'a', sessionId: 's', role: 'assistant' as const, ts: NOW - 1_000, parts: [{ type: 'text' as const, text: 'done' }] };
    expect(progressSince([reply], NOW - 5_000)).toBe(true);
    expect(progressSince([reply], NOW)).toBe(false);
  });
  it('"Stopped by you" as the last real row counts; the restart line after it does not hide it', () => {
    const stopped = { id: 'x', sessionId: 's', role: 'system' as const, ts: 1, parts: [{ type: 'notice' as const, kind: 'stopped' as const, title: 'Stopped by you' }] };
    const restarted = { id: 'r', sessionId: 's', role: 'system' as const, ts: 2, parts: [{ type: 'notice' as const, kind: 'restarted' as const, title: 'Interrupted by restart' }] };
    const user = { id: 'u', sessionId: 's', role: 'user' as const, ts: 3, parts: [{ type: 'text' as const, text: 'go' }] };
    expect(stoppedByUser([stopped, restarted])).toBe(true);
    expect(stoppedByUser([stopped, user, restarted])).toBe(false);
    expect(stoppedByUser([])).toBe(false);
  });
});

describe('per agent: what a restart allows (ticket 1382)', () => {
  const ab = (kind: Session['kind'], o: { terminal?: boolean; agy?: boolean } = {}) =>
    restartAbility({ kind, ...(o.terminal ? { handoff: { terminalId: 't', since: 1 } } : {}) }, { antigravity: o.agy === true });
  it('chat view: every agent that reopens a saved chat is resumed and carried on; DeepSeek Harness cannot be reopened', () => {
    for (const k of ['claude', 'codex', 'gemini', 'grok', 'cursor', 'kimi', 'opencode', 'acp'] as const) expect(ab(k)).toEqual({ resume: true, type: true });
    expect(ab('dsh')).toEqual({ resume: false, type: false, held: 'no-resume' });
    expect(ab('gemini', { agy: true })).toEqual({ resume: true, type: false, held: 'antigravity' });
  });
  it('terminal: Claude is typed into after SessionStart; the hook-less agents re-run their resume and nothing is typed', () => {
    expect(ab('claude', { terminal: true })).toEqual({ resume: true, type: true });
    for (const k of ['gemini', 'grok', 'cursor', 'codex', 'kimi', 'opencode'] as const) expect(ab(k, { terminal: true })).toEqual({ resume: true, type: false, held: 'terminal' });
  });
  it('the table matches what each adapter declares (resume capability)', () => {
    expect(DSH_HARNESS.capabilities.resume).toBe('none');
    expect(KIMI_HARNESS.capabilities.resume).toBe('session/load');
    expect(OPENCODE_HARNESS.capabilities.resume).toBe('session/load');
  });
});

describe('IDX-1644 restartNoteFor', () => {
  it('names the jobs a restart cut off and, apart, the ones still running', () => {
    expect(restartNoteFor([])).toBe(RESTART_RESUME.note);
    const note = restartNoteFor([
      { name: 'python3 pull2.py', kind: 'job', startedAt: 1 },
      { name: 'Explore the API', kind: 'helper', startedAt: 2 },
      { name: 'npm run watch', kind: 'job', startedAt: 3, state: 'running' },
    ]);
    expect(note).toContain('"python3 pull2.py", "Explore the API"');
    expect(note).toContain('still running after the restart');
    expect(note).toContain('"npm run watch"');
    expect(note.indexOf('pull2')).toBeLessThan(note.indexOf('npm run watch'));
  });
  it('only survivors: no "no longer running" block', () => {
    const note = restartNoteFor([{ name: 'npm run watch', kind: 'job', startedAt: 3, state: 'running' }]);
    expect(note).not.toContain('no longer running');
    expect(note).toContain('do not start them again');
  });
});

describe('IDX-1703 the restart note is the person\'s request to resume', () => {
  it('asks to continue now and report, says it is not a system notice, and keeps the safety line', () => {
    const note = restartNoteFor([]);
    expect(note).toMatch(/^Please resume the task/);
    expect(note).toContain('not a system notice');
    expect(note).toContain('reply with a short report');
    expect(note).toContain('check that it did not already run');
  });
  it('names the task from the last message, cut to the limit', () => {
    expect(restartNoteFor([], 'Fix the  login\nbug')).toContain('"Fix the login bug"');
    const long = restartNoteFor([], 'x'.repeat(1000));
    expect(long).toContain('x'.repeat(RESTART_RESUME.taskChars) + '\u2026');
    expect(long).not.toContain('x'.repeat(RESTART_RESUME.taskChars + 1));
  });
  it('lastUserTask skips tool results, commands and an earlier note', () => {
    const u = (id: string, text: string, ts: number) => ({ id, sessionId: 's', role: 'user', parts: [{ type: 'text', text }], ts }) as never;
    expect(lastUserTask([u('1', 'Ship the page', 1), u('2', '/compact', 2), u('3', restartNoteFor([]), 3)])).toBe('Ship the page');
    expect(lastUserTask([])).toBeUndefined();
  });
  it('the marker words are plain', () => {
    expect(RESTART_RESUME.copy.resumedMarker).toBe('App restarted \u00b7 resumed this chat');
  });
});
