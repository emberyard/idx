import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { LABS } from '@idx/protocol/config';
import { TRY_N_WAYS } from '@idx/protocol/config-try-n-ways';
import type { Project, Session } from '@idx/protocol/schemas';
import { CompareService, laneWorktreeOf } from '../src/compare/compare-service.js';
import { answersOnlyCall, branchFor, commandsFromPackage, compareAnswers, laneTitle, parseNumstat, portFor, riskNotes, runnerFromLocks, summaryOf } from '../src/compare/compare-rules.js';
import { openDatabase } from '../src/db/database.js';
import { LabsService } from '../src/labs/labs-service.js';
import { WorktreeService } from '../src/worktree/worktree-service.js';

const GENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TERMINAL_PROMPT: '0' };
const git = (cwd: string, ...a: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', '-C', cwd, ...a], { env: GENV, encoding: 'utf8' });
const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (): string => { const d = realpathSync(mkdtempSync(join(tmpdir(), 'idx-try-'))); dirs.push(d); return d; };

function repo(): string {
  const r = tmp();
  git(r, 'init', '-q', '-b', 'main');
  writeFileSync(join(r, 'a.txt'), 'one\n');
  git(r, 'add', '-A'); git(r, 'commit', '-q', '-m', 'init');
  return r;
}

function rig(opts: { lab?: 'off' | 'on'; path?: string; hang?: boolean; git?: (cwd: string, args: readonly string[]) => Promise<string>; copies?: { bringIn: (id: string, lead: string) => Promise<{ ok: boolean; message: string; branch?: string; files?: string[]; alreadyIn?: boolean; copyRemoved?: boolean; reason?: string; filesList?: string[] }>; remove: (id: string) => Promise<{ undoId: string; branch: string }> }; interrupt?: (id: string) => Promise<void> } = {}) {
  const root = tmp();
  const path = opts.path ?? repo();
  const db = openDatabase(':memory:');
  const labs = new LabsService({ db, log: () => undefined, features: LABS.features });
  labs.set({ id: TRY_N_WAYS.labId, state: opts.lab ?? 'on' });
  const project = { id: 'p1', name: 'proj', path } as unknown as Project;
  const sessions = new Map<string, Session>();
  const sent: Array<{ id: string; text: string; delivery?: string }> = [];
  const archived: string[] = [];
  const answers = new Map<string, string>();
  const created: Array<Record<string, unknown>> = [];
  const posted: Array<{ id: string; role: string; title?: string; text?: string }> = [];
  const hangs = new Map<string, () => void>();
  let seq = 0;
  const shellCalls: Array<{ cwd: string; cmd: string }> = [];
  const svc = new CompareService({
    db, now: () => 1000 + seq, log: () => undefined, root, labs, projects: { get: () => project },
    ...(opts.git ? { git: opts.git } : {}),
    ...(opts.copies ? { copies: opts.copies as never } : {}),
    sessions: {
      create: async (i) => { created.push(i as unknown as Record<string, unknown>); const s = { id: `s${++seq}`, projectId: i.projectId, kind: i.kind, title: i.title, status: 'idle', archived: false, model: i.model } as unknown as Session; sessions.set(s.id, s); return s; },
      send: async (id, i) => { sent.push({ id, text: i.text, ...(i.delivery ? { delivery: i.delivery } : {}) }); if (opts.hang && !i.delivery) await new Promise<void>((resolve) => { hangs.set(id, resolve); }); },
      get: (id) => { const s = sessions.get(id); if (!s) throw new Error('gone'); return s; },
      archive: async (id) => { archived.push(id); const s = sessions.get(id); if (s) s.archived = true; },
      interrupt: async (id) => { if (opts.interrupt) return opts.interrupt(id); const s = sessions.get(id); if (s) s.status = 'idle'; hangs.get(id)?.(); },
      lastAnswer: (id) => answers.get(id) ?? null,
      measured: () => ({ ms: 5000, turns: 1 }),
      post: (id, message) => {
        const part = message.parts[0];
        posted.push({ id, role: message.role, ...(part?.type === 'notice' ? { title: part.title } : {}), ...(part?.type === 'text' ? { text: part.text } : {}) });
      },
    },
    shell: async (cwd, cmd) => { shellCalls.push({ cwd, cmd }); return { code: cmd.includes('fail') ? 1 : 0, tail: 'out', ms: 12 }; },
  });
  return { svc, db, root, path, sessions, sent, archived, answers, created, posted, shellCalls, labs, project };
}

const lanes = (n: number) => Array.from({ length: n }, () => ({ kind: 'claude' as const }));
const settle = () => new Promise((r) => setTimeout(r, 50));

// Real git worktrees per lane: a busy Mac (Spotlight, fseventsd) pushes one past 5 s.
describe('Try it N ways (IDX-597)', { timeout: 30_000 }, () => {
  it('a stored Off does not turn it off', () => {
    const r = rig({ lab: 'off' });
    expect(r.svc.list({ projectId: 'p1' }).enabled).toBe(true);
  });

  it('code mode: one worktree and branch per lane on one fixed base commit, the project folder untouched', async () => {
    const r = rig();
    const base = git(r.path, 'rev-parse', 'HEAD').trim();
    const run = await r.svc.start({ projectId: 'p1', task: 'Add a flag', mode: 'code', lanes: lanes(3) });
    await settle();
    expect(run.baseSha).toBe(base);
    expect(run.lanes).toHaveLength(3);
    for (const l of run.lanes) {
      expect(existsSync(join(l.worktree!, 'a.txt'))).toBe(true);
      expect(git(l.worktree!, 'rev-parse', 'HEAD').trim()).toBe(base);
      expect(git(l.worktree!, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe(l.branch);
      expect(l.worktree!.startsWith(join(r.root, TRY_N_WAYS.folder))).toBe(true);
      expect(laneWorktreeOf(r.db, l.sessionId)).toBe(l.worktree);
    }
    expect(new Set(run.lanes.map((l) => l.port)).size).toBe(3);
    expect(git(r.path, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
    expect(git(r.path, 'status', '--porcelain').trim()).toBe('');
    // every lane got the task, with its own port, and the chats were created deferred (the first message starts them)
    expect(r.sent).toHaveLength(3);
    expect(r.sent[0]!.text).toContain('Add a flag');
    expect(r.sent[0]!.text).toContain(String(portFor(1)));
    expect(r.created.every((c) => c['deferStart'] === true)).toBe(true);
  });

  it('runs the install command once per copy, in that copy; a failing install is noted, the agent still gets the task', async () => {
    const r = rig();
    const run = await r.svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(2), installCommand: 'pnpm install' });
    await settle();
    expect(r.shellCalls.map((c) => c.cmd)).toEqual(['pnpm install', 'pnpm install']);
    expect(new Set(r.shellCalls.map((c) => c.cwd)).size).toBe(2);
    const r2 = rig();
    const run2 = await r2.svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(2), installCommand: 'fail please' });
    await settle();
    expect(r2.sent).toHaveLength(2);
    expect((await r2.svc.get(run2.id)).lanes.every((l) => l.installError === 'out')).toBe(true);
    expect(run.lanes).toHaveLength(2);
  });

  it('research mode makes no worktree, starts ordinary chats told not to change files, and compares answers', async () => {
    const r = rig();
    const run = await r.svc.start({ projectId: 'p1', task: 'Which db?', mode: 'research', lanes: [{ kind: 'claude', label: 'Claude Sonnet' }, { kind: 'gemini' }] });
    await settle();
    expect(run.lanes.every((l) => l.worktree === null && l.branch === null && l.port === null)).toBe(true);
    expect(existsSync(join(r.root, TRY_N_WAYS.folder))).toBe(false);
    expect(r.created.every((c) => c['permissionMode'] === 'ask')).toBe(true);
    expect(r.created.every((c) => !/Try \d+\/\d+/.test(String(c['title'])))).toBe(true);
    expect(r.sent[0]!.text).toContain(TRY_N_WAYS.copy.answersOnly);
    expect(r.sent[0]!.text).toContain('Which db?');
    expect(r.sent[0]!.text.toLowerCase()).not.toContain('plan mode');
    expect(run.lanes[0]!.label).toBe('Claude Sonnet');
    r.answers.set(run.lanes[0]!.sessionId, 'Use SQLite because it is embedded and simple to back up.');
    r.answers.set(run.lanes[1]!.sessionId, 'Use SQLite because it is embedded and simple to ship. Avoid Postgres entirely for the desktop app.');
    const got = await r.svc.get(run.id);
    expect(got.lanes[0]!.diff).toBeNull(); // not measured is null, never 0
    expect(got.agree.length).toBeGreaterThan(0);
    expect(got.differ.some((d) => d.n === 2 && d.text.includes('Postgres'))).toBe(true);
  });

  it('a project that cannot be copied starts answer-only runs, and a bad count is still refused', async () => {
    const plain = tmp();
    const r = rig({ path: plain });
    expect((await r.svc.canCopy('p1')).copies).toBe(false);
    const run = await r.svc.start({ projectId: 'p1', task: 'x', mode: 'code', lanes: lanes(3) });
    await settle();
    expect(run.mode).toBe('research');
    expect(run.baseSha).toBeNull();
    expect(run.lanes).toHaveLength(3);
    expect(run.lanes.every((l) => l.worktree === null && l.branch === null && l.port === null)).toBe(true);
    expect(r.created.every((c) => c['permissionMode'] === 'ask')).toBe(true);
    expect(r.sent.every((s) => s.text.includes(TRY_N_WAYS.copy.answersOnly))).toBe(true);
    expect(r.sent).toHaveLength(3);

    const empty = tmp(); git(empty, 'init', '-q', '-b', 'main');
    const r2 = rig({ path: empty });
    expect((await r2.svc.canCopy('p1')).copies).toBe(false);
    const run2 = await r2.svc.start({ projectId: 'p1', task: 'x', mode: 'code', lanes: lanes(3) });
    await settle();
    expect(run2.mode).toBe('research');
    expect(run2.baseSha).toBeNull();
    expect(run2.lanes).toHaveLength(3);
    expect(run2.lanes.every((l) => l.worktree === null && l.branch === null && l.port === null)).toBe(true);
    expect(r2.created.every((c) => c['permissionMode'] === 'ask')).toBe(true);
    expect(r2.sent).toHaveLength(3);

    const r3 = rig();
    expect((await r3.svc.canCopy('p1')).copies).toBe(true);
    await expect(r3.svc.start({ projectId: 'p1', task: 'x', mode: 'code', lanes: lanes(7) })).rejects.toThrow();
    const six = await r3.svc.start({ projectId: 'p1', task: 'six ways', mode: 'research', lanes: lanes(6) });
    expect(six.lanes).toHaveLength(6);
    await expect(r3.svc.start({ projectId: 'p1', task: '  ', mode: 'research', lanes: lanes(2) })).rejects.toThrow();
  });

  it('a copy that fails to be made says so in plain words and leaves no run', async () => {
    const r = rig({
      git: async (_cwd, args) => {
        const a = args.join(' ');
        if (a.includes('worktree add')) throw new Error('fatal: git commit failed: no commits yet');
        if (a.includes('--is-inside-work-tree')) return 'true\n';
        if (a.includes('HEAD')) return 'abc123\n';
        return '';
      },
    });
    await expect(r.svc.start({ projectId: 'p1', task: 'x', mode: 'code', lanes: lanes(3) })).rejects.toThrow(TRY_N_WAYS.copy.startFailed);
    expect(r.svc.list().runs).toEqual([]);
  });

  it('diff stats, tests and risk notes per lane', async () => {
    const r = rig({});
    const run = await r.svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(2), testCommand: 'npm test' });
    await settle();
    const [a, b] = run.lanes;
    writeFileSync(join(a!.worktree!, 'a.txt'), 'one\ntwo\n');
    writeFileSync(join(a!.worktree!, 'package.json'), '{}\n');
    const got = await r.svc.get(run.id);
    expect(got.lanes[0]!.diff).toMatchObject({ files: 2, added: 1, removed: 0 });
    expect(got.lanes[0]!.risks.join(' ')).toContain('package.json');
    expect(got.lanes[1]!.diff).toMatchObject({ files: 0, added: 0, removed: 0 });
    const t = await r.svc.runTests(run.id, 1);
    expect(t.lanes[0]!.tests).toMatchObject({ state: 'passed', exitCode: 0 });
    expect(r.shellCalls.at(-1)).toEqual({ cwd: a!.worktree, cmd: 'npm test' });
    expect(b!.tests.state).toBe('none');
  });

  it('keep puts the others away; discard saves unsaved work to the branch, removes the copy, keeps the branch', async () => {
    const r = rig();
    const run = await r.svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(3) });
    await settle();
    const [l1, l2] = run.lanes;
    writeFileSync(join(l2!.worktree!, 'new.txt'), 'precious\n');
    const kept = await r.svc.keep(run.id, 1);
    expect(kept.keptLane).toBe(1);
    expect(kept.lanes.map((l) => l.state)).toEqual(['kept', 'discarded', 'discarded']);
    expect(r.archived).toEqual([run.lanes[1]!.sessionId, run.lanes[2]!.sessionId]);
    expect(existsSync(l2!.worktree!)).toBe(false);
    expect(laneWorktreeOf(r.db, l2!.sessionId)).toBeNull();
    // the branch is kept and holds the unsaved file; a later discard of that lane changes nothing
    expect(git(r.path, 'show', `${l2!.branch}:new.txt`)).toBe('precious\n');
    await expect(r.svc.keep(run.id, 2)).rejects.toThrow();
    await expect(r.svc.discard(run.id, 1)).rejects.toThrow(TRY_N_WAYS.copy.cannotDiscardKept);
    const d = await r.svc.discard(run.id, 2);
    expect(d.lanes[1]!.state).toBe('discarded');
    expect(existsSync(l2!.worktree!)).toBe(false);
    expect(git(r.path, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('main');
    expect(existsSync(l1!.worktree!)).toBe(true);
    expect(readFileSync(join(l1!.worktree!, 'a.txt'), 'utf8')).toBe('one\n');
  });

  it('never discards a lane whose chat is working or waiting', async () => {
    const r = rig();
    const run = await r.svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(2) });
    await settle();
    r.sessions.get(run.lanes[0]!.sessionId)!.status = 'working';
    await expect(r.svc.discard(run.id, 1)).rejects.toThrow(TRY_N_WAYS.copy.cannotDiscardWorking);
    expect(existsSync(run.lanes[0]!.worktree!)).toBe(true);
  });

  it('a start that fails half-way leaves no copy and no run behind', async () => {
    const r = rig();
    const orig = r.sessions;
    let n = 0;
    const svc = new CompareService({
      db: r.db, now: () => 1, log: () => undefined, root: r.root, labs: r.labs, projects: { get: () => ({ id: 'p1', name: 'x', path: r.path }) as unknown as Project },
      sessions: { create: async (i) => { if (++n === 2) throw new Error('boom'); const s = { id: `x${n}`, projectId: i.projectId, kind: i.kind, title: i.title, status: 'idle', archived: false } as unknown as Session; orig.set(s.id, s); return s; }, send: async () => undefined, get: (id) => orig.get(id)!, archive: async () => undefined, lastAnswer: () => null, measured: () => ({ ms: 0, turns: 0 }) },
    });
    await expect(svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(2) })).rejects.toThrow('boom');
    expect(svc.list().runs).toEqual([]);
    expect(git(r.path, 'branch', '--list', 'idx/try-*').trim()).toBe('');
    expect(git(r.path, 'worktree', 'list').trim().split('\n')).toHaveLength(1);
  });

  it('runs four lanes at once and queues the rest, then refuses when the queue is full', async () => {
    const r = rig({ hang: true });
    const first = await r.svc.start({ projectId: 'p1', task: 'Task one', mode: 'research', lanes: lanes(6) });
    expect(r.sent).toHaveLength(4);
    expect(first.lanes.filter((l) => l.queued).map((l) => l.n)).toEqual([5, 6]);
    const second = await r.svc.start({ projectId: 'p1', task: 'Task two', mode: 'research', lanes: lanes(6) });
    expect(second.lanes.every((l) => l.queued)).toBe(true);
    expect(r.sent).toHaveLength(4);
    await expect(r.svc.start({ projectId: 'p1', task: 'Task three', mode: 'research', lanes: lanes(2) })).rejects.toThrow(/Too many are already going/);
    await r.svc.note(first.id, 'also this');
    expect(r.sent.filter((s) => s.text === 'also this')).toHaveLength(4);
    expect(r.sent.find((s) => s.text === 'also this' && s.id === first.lanes[0]!.sessionId)?.delivery).toBe('now');
    await r.svc.stop(first.id, 1);
    await settle();
    expect(r.sent.some((s) => s.text.includes('Task one') && s.text.includes('also this'))).toBe(true);
    expect(r.sent.filter((s) => s.text.includes('Task one'))).toHaveLength(5);
  });

  it('steers one lane now, and a working lane takes a shared note without cutting the turn', async () => {
    const r = rig();
    const run = await r.svc.start({ projectId: 'p1', task: 'Which db?', mode: 'research', lanes: lanes(2) });
    await settle();
    r.sessions.get(run.lanes[0]!.sessionId)!.status = 'working';
    await r.svc.note(run.id, 'use sqlite');
    const notes = r.sent.filter((s) => s.text === 'use sqlite');
    expect(notes.map((s) => s.delivery).sort()).toEqual(['now', 'queue']);
    await r.svc.steer(run.id, 2, 'shorter');
    expect(r.sent.at(-1)).toMatchObject({ id: run.lanes[1]!.sessionId, text: 'shorter', delivery: 'now' });
  });

  it('a failed bring-in leaves every copy in place', async () => {
    const r = rig({ copies: {
      bringIn: async () => ({ ok: false, reason: 'protected', message: 'main is a protected branch. Start from a new branch, then bring the changes in.', files: [] }),
      remove: async () => { throw new Error('should not remove'); },
    } });
    const run = await r.svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(2) });
    await settle();
    await expect(r.svc.pick(run.id, 1)).rejects.toThrow(/protected branch/);
    expect(existsSync(run.lanes[0]!.worktree!)).toBe(true);
    expect(existsSync(run.lanes[1]!.worktree!)).toBe(true);
    expect((await r.svc.get(run.id)).lanes.map((l) => l.state)).toEqual(['active', 'active']);
  });

  it('pick brings the winner into the lead branch and removes the other copies and branches', async () => {
    const r = rig();
    git(r.path, 'config', 'commit.gpgsign', 'false');
    git(r.path, 'switch', '-c', 'idx/lead');
    const copies = new WorktreeService({
      db: r.db, now: () => Date.now(), log: () => undefined, root: r.root, allows: () => true,
      projects: { get: () => ({ id: 'p1', path: r.path }) },
      chats: () => [...r.sessions.values()],
      cwd: (s) => laneWorktreeOf(r.db, s.id) ?? r.path,
      note: () => undefined,
    });
    const shared = new CompareService({
      db: r.db, now: () => 5_000, log: () => undefined, root: r.root, labs: r.labs, projects: { get: () => r.project },
      copies: { bringIn: (id, lead) => copies.bringIn(id, lead), remove: (id) => copies.remove(id) },
      sessions: {
        create: async (i) => {
          const s = { id: `w${r.sessions.size + 1}`, projectId: i.projectId, kind: i.kind, title: i.title, status: 'idle', archived: false, model: i.model } as unknown as Session;
          r.sessions.set(s.id, s);
          return s;
        },
        send: async () => undefined,
        get: (id) => { const s = r.sessions.get(id); if (!s) throw new Error('gone'); return s; },
        archive: async (id) => { const s = r.sessions.get(id); if (s) s.archived = true; },
        interrupt: async (id) => { const s = r.sessions.get(id); if (s) s.status = 'idle'; },
        lastAnswer: () => 'Added the line.',
        measured: () => ({ ms: 10, turns: 1 }),
      },
    });
    const run = await shared.start({ projectId: 'p1', task: 'add a line', mode: 'code', lanes: lanes(3) });
    await settle();
    writeFileSync(join(run.lanes[0]!.worktree!, 'winner.txt'), 'yes\n');
    writeFileSync(join(run.lanes[1]!.worktree!, 'loser.txt'), 'no\n');
    const picked = await shared.pick(run.id, 1);
    expect(existsSync(join(r.path, 'winner.txt'))).toBe(true);
    expect(existsSync(join(r.path, 'loser.txt'))).toBe(false);
    expect(existsSync(run.lanes[1]!.worktree!)).toBe(false);
    expect(existsSync(run.lanes[2]!.worktree!)).toBe(false);
    expect(git(r.path, 'rev-parse', '--abbrev-ref', 'HEAD').trim()).toBe('idx/lead');
    expect(git(r.path, 'branch', '--list', run.lanes[1]!.branch!).trim()).toBe('');
    expect(git(r.path, 'branch', '--list', run.lanes[0]!.branch!).trim()).not.toBe('');
    expect(picked.keptLane).toBe(1);
    expect(picked.broughtIn).toBeTruthy();
    expect(picked.lanes[0]!.state).toBe('kept');
    expect(picked.lanes[1]!.state).toBe('discarded');
  });

  it('research pick keeps the lane and does not bring a copy in', async () => {
    let called = false;
    const r = rig({ copies: { bringIn: async () => { called = true; return { ok: true, message: 'no' }; }, remove: async () => ({ undoId: 'u', branch: 'b' }) } });
    const run = await r.svc.start({ projectId: 'p1', task: 'Which db?', mode: 'research', lanes: lanes(2) });
    await settle();
    const kept = await r.svc.pick(run.id, 1);
    expect(called).toBe(false);
    expect(kept.keptLane).toBe(1);
    expect(kept.lanes.map((l) => l.state)).toEqual(['kept', 'discarded']);
  });

  it('still working after a stop refuses the pick and leaves the copies', async () => {
    const r = rig({
      interrupt: async () => undefined,
      copies: { bringIn: async () => ({ ok: true, message: 'in', copyRemoved: true }), remove: async () => { throw new Error('no'); } },
    });
    const run = await r.svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(2) });
    await settle();
    r.sessions.get(run.lanes[0]!.sessionId)!.status = 'working';
    await expect(r.svc.pick(run.id, 1)).rejects.toThrow(TRY_N_WAYS.copy.stopFirst);
    expect(existsSync(run.lanes[0]!.worktree!)).toBe(true);
    expect(existsSync(run.lanes[1]!.worktree!)).toBe(true);
  });

  it('ticket 1922: Clean up keeps a branch that holds work which was never picked', async () => {
    const r = rig();
    const run = await r.svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(2) });
    await settle();
    const lane = run.lanes[1]!;
    writeFileSync(join(lane.worktree!, 'only-here.txt'), 'work');
    await r.svc.discard(run.id, 2);
    await r.svc.cleanup();
    expect(git(r.path, 'show', `${lane.branch}:only-here.txt`).trim()).toBe('work');
  });

  it('Clean up deletes a discarded branch and leaves a live copy, and ages tries past the newest dozen', async () => {
    const r = rig();
    const run = await r.svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(2) });
    await settle();
    const [keep, drop] = run.lanes;
    await r.svc.discard(run.id, 2);
    expect(git(r.path, 'branch', '--list', drop!.branch!).trim()).not.toBe('');
    const cleaned = await r.svc.cleanup();
    expect(cleaned.branches).toBeGreaterThan(0);
    expect(git(r.path, 'branch', '--list', drop!.branch!).trim()).toBe('');
    expect(git(r.path, 'branch', '--list', keep!.branch!).trim()).not.toBe('');
    expect(existsSync(keep!.worktree!)).toBe(true);
    // ticket 1922: a branch with no lane row here is not ours to delete (the other install may have made it).
    git(r.path, 'branch', 'idx/try-orphan-1');
    await r.svc.cleanup();
    expect(git(r.path, 'branch', '--list', 'idx/try-orphan-1').trim()).not.toBe('');
    r.db.prepare('UPDATE compare_runs SET created_at = 1 WHERE id = ?').run(run.id);
    r.sessions.get(keep!.sessionId)!.status = 'working';
    for (let i = 0; i < 13; i++) await r.svc.start({ projectId: 'p1', task: `old ${i}`, mode: 'research', lanes: lanes(2) });
    expect(existsSync(keep!.worktree!)).toBe(true);
    expect(git(r.path, 'branch', '--list', keep!.branch!).trim()).not.toBe('');
  });

  it('archives a try and hides it until it is kept again', async () => {
    const r = rig();
    const run = await r.svc.start({ projectId: 'p1', task: 't', mode: 'research', lanes: lanes(2) });
    await settle();
    expect((await r.svc.archive(run.id)).archived).toBe(true);
    expect(r.svc.list({ projectId: 'p1' }).runs.map((x) => x.id)).not.toContain(run.id);
    expect(r.svc.list({ projectId: 'p1', includeArchived: true }).runs.map((x) => x.id)).toContain(run.id);
    await r.svc.keepRun(run.id);
    expect(r.svc.list({ projectId: 'p1' }).runs.map((x) => x.id)).toContain(run.id);
  });

  it('every lane inherits the starting chat mode, and plan becomes ask', async () => {
    const bypass = rig();
    bypass.sessions.set('src', { id: 'src', permissionMode: 'bypass', status: 'idle', projectId: 'p1', kind: 'claude', title: 'home', archived: false } as unknown as Session);
    await bypass.svc.start({ projectId: 'p1', task: 'Add a flag', mode: 'code', sourceSessionId: 'src', lanes: lanes(2) });
    await settle();
    expect(bypass.created.every((c) => c['permissionMode'] === 'bypass')).toBe(true);
    const planned = rig();
    planned.sessions.set('src', { id: 'src', permissionMode: 'plan', status: 'idle', projectId: 'p1', kind: 'claude', title: 'home', archived: false } as unknown as Session);
    const run = await planned.svc.start({ projectId: 'p1', task: 'Which db?', mode: 'research', sourceSessionId: 'src', lanes: lanes(2) });
    await settle();
    expect(planned.created.every((c) => c['permissionMode'] === 'ask')).toBe(true);
    expect(run.sourceSessionId).toBe('src');
    const listed = planned.svc.list({ projectId: 'p1' }).runs[0]!;
    expect(listed.laneSessionIds).toEqual(run.lanes.map((l) => l.sessionId));
    expect(listed.needsYou).toBe(false);
    planned.sessions.get(run.lanes[1]!.sessionId)!.status = 'needs_you';
    expect(planned.svc.list({ projectId: 'p1' }).runs[0]!.needsYou).toBe(true);
  });

  it('an answers-only run allows a safe read, refuses a write, and asks a question; a copy is left to its own mode', async () => {
    const r = rig();
    const answers = await r.svc.start({ projectId: 'p1', task: 'Which db?', mode: 'research', lanes: lanes(2) });
    await settle();
    const id = answers.lanes[0]!.sessionId;
    const ctx = { cwd: r.path, home: '/Users/someone' };
    expect(r.svc.answersOnlyGate(id, 'Bash', { command: 'ls -la' }, ctx)).toBe('allow');
    expect(r.svc.answersOnlyGate(id, 'Write', { file_path: join(r.path, 'a.txt') }, ctx)).toBe('refuse');
    expect(r.svc.answersOnlyGate(id, 'AskUserQuestion', { questions: [] }, ctx)).toBe('ask');
    const boom: Record<string, unknown> = {};
    Object.defineProperty(boom, 'command', { get() { throw new Error('unreadable'); } });
    expect(r.svc.answersOnlyGate(id, 'Bash', boom, ctx)).toBe('refuse');
    const code = await r.svc.start({ projectId: 'p1', task: 'Add a flag', mode: 'code', lanes: lanes(2) });
    await settle();
    expect(r.svc.answersOnlyGate(code.lanes[0]!.sessionId, 'Write', { file_path: join(r.path, 'a.txt') }, ctx)).toBeNull();
    expect(r.svc.answersOnlyGate('not-a-lane', 'Bash', { command: 'ls' }, ctx)).toBeNull();
  });

  it('keep adds the answer to the starting chat, and a failed bring-in leaves every copy', async () => {
    const r = rig();
    r.sessions.set('src', { id: 'src', permissionMode: 'ask', status: 'idle', projectId: 'p1', kind: 'claude', title: 'home', archived: false } as unknown as Session);
    const run = await r.svc.start({
      projectId: 'p1', task: 'Which db?', mode: 'research', sourceSessionId: 'src',
      lanes: [{ kind: 'claude' as const, label: 'Claude Sonnet' }, { kind: 'gemini' as const }],
    });
    await settle();
    r.answers.set(run.lanes[0]!.sessionId, 'Use SQLite.');
    const kept = await r.svc.keep(run.id, 1);
    expect(kept.archived).toBeUndefined();
    expect(kept.lanes.map((l) => l.state)).toEqual(['kept', 'discarded']);
    expect(r.posted.map((p) => p.title ?? p.text)).toEqual([TRY_N_WAYS.copy.keptFrom('Claude Sonnet'), 'Use SQLite.']);
    expect(r.posted.every((p) => p.id === 'src')).toBe(true);

    const blocked = rig({ copies: {
      bringIn: async () => ({ ok: false, reason: 'conflict' as const, message: 'Two copies changed the same lines in a.txt.', files: ['a.txt'] }),
      remove: async () => { throw new Error('should not remove'); },
    } });
    const code = await blocked.svc.start({ projectId: 'p1', task: 't', mode: 'code', lanes: lanes(2) });
    await settle();
    await expect(blocked.svc.keep(code.id, 1)).rejects.toThrow(/same lines/);
    expect(existsSync(code.lanes[0]!.worktree!)).toBe(true);
    expect(existsSync(code.lanes[1]!.worktree!)).toBe(true);
    expect((await blocked.svc.get(code.id)).lanes.map((l) => l.state)).toEqual(['active', 'active']);
  });
});

describe('compare rules', () => {
  it('parses numstat (binary files count as a file, not lines) and names branches and ports', () => {
    expect(parseNumstat('3\t1\ta.ts\n-\t-\timg.png\n', ['gone.ts'], ['new.ts'])).toEqual({ files: 3, added: 3, removed: 1, deleted: 1, paths: ['a.ts', 'img.png', 'new.ts'] });
    expect(branchFor('abcdef12-0000', 2)).toBe('idx/try-abcdef-2');
    expect(portFor(1)).toBe(TRY_N_WAYS.port.base);
  });
  it('risk notes: lockfile, manifest, ci, secrets, deletes, size; nothing for a calm change; unknown stays unknown', () => {
    const d = { files: 30, added: 900, removed: 0, deleted: 2, paths: ['pnpm-lock.yaml', 'sub/package.json', '.github/workflows/x.yml', '.env.local'] };
    const n = riskNotes(d).join('|');
    for (const w of ['pnpm-lock.yaml', 'package.json', '.github/workflows', '.env.local', 'Deletes 2', 'Large change', 'Touches 30']) expect(n).toContain(w);
    expect(riskNotes({ files: 1, added: 2, removed: 1, deleted: 0, paths: ['src/a.ts'] })).toEqual([]);
    expect(riskNotes(null)).toEqual([]);
  });
  it('reads a dev and test script, and skips the placeholder that only says no test is specified', () => {
    expect(runnerFromLocks(['pnpm-lock.yaml', 'package-lock.json'])).toBe('pnpm');
    expect(runnerFromLocks(['yarn.lock'])).toBe('yarn');
    expect(runnerFromLocks(['bun.lockb'])).toBe('bun');
    expect(runnerFromLocks([])).toBe('npm');
    expect(commandsFromPackage({ scripts: { dev: 'vite', test: 'vitest' } }, 'pnpm')).toEqual({ dev: 'pnpm run dev', test: 'pnpm run test' });
    expect(commandsFromPackage({ scripts: { start: 'node server.js', test: 'echo "Error: no test specified" && exit 1' } }, 'npm')).toEqual({ dev: 'npm run start', test: null });
    expect(summaryOf('Use SQLite because it is embedded and simple.')).toContain('SQLite');
    expect(summaryOf('short')).toBe('short');
    expect(summaryOf(null)).toBeNull();
  });
  it('a lane title is the task, and an answers-only call allows only a safe read', () => {
    expect(laneTitle(1, 3, 'Which database should this app use?')).not.toMatch(/Try \d+\/\d+/);
    expect(laneTitle(1, 3, 'Which database should this app use?')).toContain('Which database');
    expect(answersOnlyCall({ level: 'safe', ruleId: 'read.safe', reason: 'Only reads' })).toBe('allow');
    expect(answersOnlyCall({ level: 'safe', ruleId: 'write.project', reason: 'Inside the project' })).toBe('refuse');
    expect(answersOnlyCall({ level: 'serious', ruleId: 'content.needs-you', reason: 'A question' })).toBe('ask');
    expect(answersOnlyCall({ level: 'serious', ruleId: 'read.credential', reason: 'Reads a credential' })).toBe('ask');
    expect(answersOnlyCall(null)).toBe('refuse');
    expect(answersOnlyCall({ level: 'caution', ruleId: 'tool.unknown', reason: 'Unknown' })).toBe('refuse');
  });
  it('agreement is word overlap only; one answer alone has nothing shared', () => {
    expect(compareAnswers([{ n: 1, text: 'Only one lane answered here today.' }, { n: 2, text: null }])).toEqual({ agree: [], differ: [{ n: 1, text: 'Only one lane answered here today.' }] });
  });
});
