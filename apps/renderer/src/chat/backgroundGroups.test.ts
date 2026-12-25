import { describe, expect, it } from 'vitest';
import type { ChatAgentProc } from '../host/rpc';
import { calmJobName, foldIdentical, plainNote, workModel } from './backgroundGroups';
import type { NoticePart, TaskPart } from './timeline';

/* IDX-1552: the rules behind the calm Background work. */
const NOW = 1_000_000_000;
const task = (o: Partial<TaskPart>): TaskPart => ({ type: 'task', taskId: 't', taskType: 'local_agent', description: 'Worker', status: 'running', background: true, startedAt: NOW - 600_000, ...o });
const proc = (o: Partial<ChatAgentProc>): ChatAgentProc => ({ sessionId: 's', pid: 1, startedAt: NOW - 300_000, alive: true, kind: 'job', program: 'node x.mjs', name: 'node x.mjs', ...o });

describe('calmJobName: a plain name from the command, by rules', () => {
  it('names a live check by its suite, through wrappers and the label', () => {
    expect(calmJobName('gtimeout -k 30 1200 live-lock.sh relrun30-menus pnpm --dir n30-relrun live:menus menus-out')).toBe('Live check: menus');
    expect(calmJobName('pnpm --dir n30-redfix live:details details-before')).toBe('Live check: details');
    expect(calmJobName('cd /tmp/x && nohup scripts/live/live-lock.sh a pnpm live:approvals out')).toBe('Live check: approvals');
  });
  it('falls back to the first meaningful word: the script for an interpreter, the script for a package manager', () => {
    expect(calmJobName('node watchdog.mjs 78302 78302-mx2t3f0s')).toBe('watchdog.mjs');
    expect(calmJobName('node --no-warnings /a/b/browser-overlay-probe.mjs overlay-probe')).toBe('browser-overlay-probe.mjs');
    expect(calmJobName('pnpm --dir n30 typecheck')).toBe('pnpm typecheck');
    expect(calmJobName('O=/tmp/x timeout 20 sleep 5')).toBe('sleep');
    expect(calmJobName('')).toBe('Background task');
  });
});

describe('workModel: workers first, their jobs under them, everything ended in one list', () => {
  const tasks = [task({ taskId: 'w1', description: 'RELRUN30 full live run', startedAt: NOW - 1_800_000 }), task({ taskId: 'w2', description: 'REDFIX30 known red suites', startedAt: NOW - 1_700_000 })];
  const procs = [
    proc({ pid: 1, program: 'node a.mjs', name: 'node a.mjs', startedAt: NOW - 1_000_000 }),
    proc({ pid: 2, program: 'node b.mjs', name: 'node b.mjs', alive: false, startedAt: NOW - 900_000, endedAt: NOW - 800_000 }),
    proc({ pid: 3, program: 'node c.mjs', name: 'node c.mjs', startedAt: NOW - 3_000_000 }),
    proc({ pid: 4, program: 'node a.mjs', name: 'node a.mjs', alive: false, startedAt: NOW - 500_000, endedAt: NOW - 400_000 }),
  ];
  const m = workModel(tasks, procs, (t) => t.description, 0);
  it('lists the running workers newest first and puts a job under the newest worker that had started', () => {
    expect(m.groups.map((g) => g.worker.name)).toEqual(['REDFIX30 known red suites', 'RELRUN30 full live run']);
    expect(m.groups[0]!.jobs.map((j) => j.name)).toEqual(['a.mjs']);
    expect(m.groups[0]!.running).toBe(1);
  });
  it('a job that began before any worker is "other"; it is never dropped', () => {
    expect(m.other.map((j) => j.name)).toEqual(['c.mjs']);
  });
  it('everything that ended is one list (once per name, newest first)', () => {
    expect(m.finished.map((j) => j.name)).toEqual(['a.mjs', 'b.mjs']);
  });
  it('a program the chat itself named keeps that name; only a raw command line gets a plain name', () => {
    const k = workModel([], [proc({ pid: 9, program: 'node watch-ci.js --interval 30', name: 'ci-watch' }), proc({ pid: 10, program: 'node x.mjs 1', name: 'node x.mjs 1' })], (t) => t.description, 0);
    expect([...k.other.map((j) => j.name)].sort()).toEqual(['ci-watch', 'x.mjs']);
  });
  it('a task with a parent keeps it', () => {
    const k = workModel([tasks[0]!, task({ taskId: 'j', taskType: 'local_bash', description: 'node z.mjs', parentTaskId: 'w1', startedAt: NOW - 100 })], [], (t) => t.description, 0);
    expect(k.groups[0]!.jobs.map((j) => j.id)).toEqual(['j']);
  });
});

describe('plainNote: a held-category note says what and where', () => {
  const note = (o: Partial<NoticePart>): NoticePart => ({ type: 'notice', kind: 'info', title: 'Ran in Run without asking: Delete outside the project', ...o });
  it('names what was deleted and where, in words, with the whole path when opened', () => {
    const t = plainNote(note({ bypassRan: { kinds: ['delete-outside'] }, approval: { command: 'rm -rf /Users/demo/research/day-2026-11-30/REDFIX30/out', level: 'serious', reason: 'x' } }));
    expect(t?.title).toBe('Deleted "out" in REDFIX30');
    expect(t?.detail).toContain('/Users/demo/research/day-2026-11-30/REDFIX30/out');
  });
  it('keeps the note when there is nothing to read', () => {
    expect(plainNote(note({ bypassRan: { kinds: ['delete-outside'] } }))).toBeNull();
    expect(plainNote(note({ bypassRan: { kinds: ['publish'] }, approval: { command: 'npm publish', level: 'serious', reason: 'x' } }))).toBeNull();
  });
});

describe('foldIdentical: three or more of the same name become one counted entry', () => {
  const item = (id: string, name: string) => ({ id, kind: 'job' as const, name, running: true, startedAt: 0 });
  it('folds at the threshold, keeps the order of first appearance, leaves smaller groups alone', () => {
    const out = foldIdentical([item('1', 'a'), item('2', 'b'), item('3', 'a'), item('4', 'b'), item('5', 'a')]);
    expect(out.map((f) => [f.name, f.items.length])).toEqual([['a', 3], ['b', 1], ['b', 1]]);
  });
});
