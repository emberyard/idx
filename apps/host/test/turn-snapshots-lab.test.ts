import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import type { SendInput } from '@idx/protocol/driver';
import { SNAPSHOTS } from '@idx/protocol/config';
import { afterEach, describe, expect, it } from 'vitest';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { ShadowStore } from '../src/snapshots/shadow-store.js';
import { makeTestEnv, unlockedSecrets, waitFor, type TestEnv } from './helpers.js';

/**
 * IDX-625 P1: turn snapshots for every CLI. The fake "gemini" agent below changes files with no hook and no tool event (like
 * a shell command), so only the shadow store can see it; the Claude-kind fake uses its pre-edit hook.
 */

/** A CLI with no file hook: `write <file> <text>` writes, `rm <file>` deletes, `hold` keeps the turn running after an Edit step. */
class ShellFake extends FakeDriver {
  cwd = '';
  override async start(opts: Parameters<FakeDriver['start']>[0]): Promise<void> { this.cwd = opts.cwd; await super.start(opts); }
  override async send(input: SendInput): Promise<{ messageId: string }> {
    const id = `u-${Math.random().toString(36).slice(2)}`;
    const emit = this.events.emit.bind(this.events);
    emit('message', { id, sessionId: this.sessionId, role: 'user', parts: [{ type: 'text', text: input.text }], ts: 1 });
    emit('status', { status: 'working' });
    // `quiet <file> <text>`: changes the file first and says nothing for a while (the turn-start snapshot can finish meanwhile).
    // `sleep <ms>` (anywhere): says nothing for that long first, so the turn-start snapshot is stored before the agent's first sign of work.
    const sleep = /\bsleep (\d+)/.exec(input.text);
    if (sleep) await new Promise((r) => setTimeout(r, Number(sleep[1])));
    const quiet = /^quiet (\S+) (.*)$/.exec(input.text);
    if (quiet) {
      writeFileSync(join(this.cwd, quiet[1]!), quiet[2]!);
      await new Promise((r) => setTimeout(r, 1500));
    }
    emit('message', { id: `a-${id}`, sessionId: this.sessionId, role: 'assistant', parts: [{ type: 'text', text: 'ok' }], ts: 1 });
    for (const line of input.text.split(';').map((x) => x.trim())) {
      const w = /^write (\S+) (.*)$/.exec(line);
      const r = /^rm (\S+)$/.exec(line);
      if (w) writeFileSync(join(this.cwd, w[1]!), w[2]!.replace(/\\n/g, '\n'));
      if (r) rmSync(join(this.cwd, r[1]!));
      if (line === 'hold') {
        emit('message', { id: `t-${id}`, sessionId: this.sessionId, role: 'assistant', parts: [{ type: 'tool_use', id: `tu-${id}`, name: 'Edit', input: { file_path: 'x' } }], ts: 1 });
        return { messageId: id };
      }
    }
    emit('status', { status: 'done', attention: 'done' });
    return { messageId: id };
  }
}

let env: TestEnv;
let sessions: SessionService;
let projects: ProjectService;
let enabled: Set<string>;
let logs: string[];
afterEach(async () => { await sessions.stopAll(); await sessions.turnSnaps.settled(); env.cleanup(); });

function setup(): { projectId: string; folder: string } {
  env = makeTestEnv();
  logs = [];
  env.deps = { ...env.deps, log: (m: string) => { logs.push(m); } };
  enabled = new Set();
  const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
  projects = new ProjectService(env.deps);
  const folder = join(env.root, 'work');
  mkdirSync(folder);
  sessions = new SessionService({
    ...env.deps, projects, profiles, attention: new AttentionService(env.deps), home: env.root,
    labs: { allows: (id, ctx) => id === SNAPSHOTS.labId && typeof ctx?.projectId === 'string' && enabled.has(ctx.projectId) },
    drivers: { gemini: (id) => new ShellFake(id, { kind: 'gemini' }), claude: (id) => new FakeDriver(id, { kind: 'claude', autoReply: true }) },
  });
  const p = projects.create({ path: folder });
  return { projectId: p.id, folder };
}

const prompts = (sid: string) => sessions.messages(sid, { limit: 500 }).messages.filter((m) => m.role === 'user');
const listing = (dir: string): string[] => readdirSync(dir).sort();

describe('turn snapshots (IDX-625)', { timeout: 30_000 }, () => {
  it('a CLI with no hooks: turn → snapshot → restore → undo; the folder gets no new files', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    writeFileSync(join(folder, 'notes.md'), 'v1');
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await sessions.send(s.id, { text: 'look around' });
    await sessions.turnSnaps.settled();
    await sessions.send(s.id, { text: 'write notes.md v2; write new.md fresh' });
    await sessions.turnSnaps.settled();
    expect(readFileSync(join(folder, 'notes.md'), 'utf8')).toBe('v2');
    expect(listing(folder)).toEqual(['new.md', 'notes.md']); // nothing of IDX's in the folder
    const [, second] = prompts(s.id);
    const plan = await sessions.snapshotPlan(s.id, second!.id);
    expect(plan.available).toBe(true);
    expect(plan.files.map((f) => `${f.effect}:${f.path}`).sort()).toEqual(['remove:new.md', 'revert:notes.md']);
    expect(readFileSync(join(folder, 'notes.md'), 'utf8')).toBe('v2'); // a plan changes nothing
    const r = await sessions.snapshotRestore(s.id, second!.id, plan.files.map((f) => f.path));
    expect(r.files).toBe(2);
    expect(readFileSync(join(folder, 'notes.md'), 'utf8')).toBe('v1');
    expect(existsSync(join(folder, 'new.md'))).toBe(false);
    expect(listing(folder)).toEqual(['notes.md']);
    const notice = sessions.messages(s.id, { limit: 500 }).messages.flatMap((m) => m.parts).find((p) => p.type === 'notice' && /Undid the reply/.test(p.title));
    expect(notice).toBeTruthy();
    // the plan now offers the undo; undo brings the turn's work back
    const again = await sessions.snapshotPlan(s.id, second!.id);
    expect(again.undo?.undoId).toBe(r.undoId);
    await sessions.snapshotUndo(s.id, second!.id, r.undoId);
    expect(readFileSync(join(folder, 'notes.md'), 'utf8')).toBe('v2');
    expect(readFileSync(join(folder, 'new.md'), 'utf8')).toBe('fresh');
    expect((await sessions.snapshotPlan(s.id, second!.id)).undo).toBeNull();
    // the store lives in IDX's data folder
    expect(existsSync(join(env.deps.paths.root, SNAPSHOTS.dirName, `${projectId}.git`, 'HEAD'))).toBe(true);
  });

  it('a CLI that changes files before it says anything: the racing start snapshot is not taken as "before"', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    writeFileSync(join(folder, 'a.md'), 'old');
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await sessions.send(s.id, { text: 'look' });
    await sessions.turnSnaps.settled();
    await sessions.send(s.id, { text: 'quiet a.md new' });
    await sessions.turnSnaps.settled();
    const u2 = prompts(s.id)[1]!;
    expect((await sessions.snapshotPlan(s.id, u2.id)).files.map((f) => f.path)).toEqual(['a.md']);
    await sessions.snapshotRestore(s.id, u2.id, ['a.md']);
    expect(readFileSync(join(folder, 'a.md'), 'utf8')).toBe('old');
  });

  it('Labs Off: no snapshots at all, nothing restorable, and the turn still runs', async () => {
    const { projectId, folder } = setup();
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await sessions.send(s.id, { text: 'write a.md 1' });
    await sessions.turnSnaps.settled();
    expect(readFileSync(join(folder, 'a.md'), 'utf8')).toBe('1');
    expect(existsSync(join(env.deps.paths.root, SNAPSHOTS.dirName))).toBe(false);
    const plan = await sessions.snapshotPlan(s.id, prompts(s.id)[0]!.id);
    expect(plan).toMatchObject({ available: false, reason: SNAPSHOTS.copy.none });
  });

  it('a failing store never blocks a turn; after 3 failures in a day the project gets no more tries', async () => {
    const { projectId } = setup();
    enabled.add(projectId);
    let tries = 0;
    const store = sessions.turnSnaps.store as ShadowStore;
    store.snapshot = async () => { tries++; throw new Error('disk full'); };
    const s = await sessions.create({ projectId, kind: 'gemini' });
    for (const t of ['write a.md 1', 'write a.md 2', 'write a.md 3']) await sessions.send(s.id, { text: t });
    await sessions.turnSnaps.settled();
    expect(sessions.get(s.id).status).toBe('done');
    expect(tries).toBe(3);
    expect(logs.some((l) => /no more snapshots for it today/.test(l))).toBe(true);
    expect(sessions.turnSnaps.active(projectId)).toBe(false);
    env.tick(24 * 60 * 60 * 1000); // next day: tries again
    expect(sessions.turnSnaps.active(projectId)).toBe(true);
  });

  it('Claude-kind fake: the pre-edit hook path; the start snapshot taken after the edit is not used as "before"', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    writeFileSync(join(folder, 'a.txt'), 'original\n');
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'first question' });
    await sessions.turnSnaps.settled();
    await sessions.send(s.id, { text: 'edit a.txt' }); // the fake edits synchronously, before any snapshot can run
    await sessions.turnSnaps.settled();
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toMatch(/fake edit/);
    const u2 = prompts(s.id)[1]!;
    const plan = await sessions.snapshotPlan(s.id, u2.id);
    expect(plan.files.map((f) => f.path)).toEqual(['a.txt']);
    await sessions.snapshotRestore(s.id, u2.id, ['a.txt']);
    expect(readFileSync(join(folder, 'a.txt'), 'utf8')).toBe('original\n');
  });

  it('Diff revert and Rewind take a snapshot first', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    writeFileSync(join(folder, 'a.txt'), 'original\n');
    const s = await sessions.create({ projectId, kind: 'claude' });
    await sessions.send(s.id, { text: 'edit a.txt' });
    await sessions.turnSnaps.settled();
    const summary = sessions.messages(s.id, { limit: 500 }).messages.find((m) => m.parts.some((p) => p.type === 'files_changed'))!;
    await waitFor(() => sessions.messages(s.id, { limit: 500 }).messages.find((m) => m.id === summary.id)?.parts.some((p) => p.type === 'files_changed' && p.diff === true) || undefined);
    await sessions.revert(s.id, summary.id, 'a.txt');
    const reasons = sessions.turnSnaps.store.entries(projectId).map((e) => e.reason);
    expect(reasons).toContain('before-revert');
  });

  it('one writer per folder: a second chat that starts editing while another edits gets one quiet notice, recorded', async () => {
    const { projectId } = setup();
    enabled.add(projectId);
    const a = await sessions.create({ projectId, kind: 'gemini', title: 'Chat A' });
    const b = await sessions.create({ projectId, kind: 'gemini', title: 'Chat B' });
    await sessions.send(a.id, { text: 'hold' });
    await sessions.send(b.id, { text: 'hold' });
    const notes = sessions.messages(b.id, { limit: 500 }).messages.flatMap((m) => m.parts).filter((p) => p.type === 'notice' && p.kind === 'info');
    expect(notes).toHaveLength(1);
    expect(notes[0]).toMatchObject({ title: SNAPSHOTS.copy.secondWriter('Chat A') });
    expect(sessions.messages(a.id, { limit: 500 }).messages.flatMap((m) => m.parts).some((p) => p.type === 'notice')).toBe(false);
    const logFile = join(env.deps.paths.root, SNAPSHOTS.dirName, SNAPSHOTS.oneWriterLog);
    const line = await waitFor(() => { try { const t = readFileSync(logFile, 'utf8'); return t.endsWith('\n') ? t.trim() : undefined; } catch { return undefined; } });
    const rec = JSON.parse(line) as Record<string, unknown>;
    expect(rec).toMatchObject({ projectId, writer: a.id, second: b.id });
  });

  it('cwdFor(session) is the project folder for every chat (no behaviour change)', async () => {
    const { projectId, folder } = setup();
    const s = await sessions.create({ projectId, kind: 'claude' });
    expect(sessions.cwdFor(s)).toBe(projects.get(projectId).path);
    expect(sessions.workspaceFor(s)).toEqual({ host: 'local', path: folder });
    await sessions.send(s.id, { text: 'hi' });
    expect(sessions.cwdFor(s)).toBe(folder);
  });
});

describe('Undo this turn (IDX-684)', { timeout: 60_000 }, () => {
  const send = async (id: string, text: string): Promise<void> => { await sessions.send(id, { text }); await sessions.turnSnaps.settled(); };
  const read = (folder: string, f: string): string => readFileSync(join(folder, f), 'utf8');

  it('puts back only what the turn changed; a file changed again by a later turn is refused and named', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    writeFileSync(join(folder, 'keep.md'), 'untouched');
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await send(s.id, 'look'); // a first turn has no "before" yet
    await send(s.id, 'write a.md A1; write b.md B1');
    await send(s.id, 'write a.md A2');
    const [, first, second] = prompts(s.id);
    const plan = await sessions.snapshotPlan(s.id, first!.id);
    const byPath = Object.fromEntries(plan.files.map((f) => [f.path, f]));
    expect(Object.keys(byPath).sort()).toEqual(['a.md', 'b.md']); // keep.md was not touched by the turn: not listed
    expect(byPath['b.md']).toMatchObject({ status: 'ready', effect: 'remove' });
    expect(byPath['a.md']).toMatchObject({ status: 'changed', changedBy: { kind: 'turn', messageId: second!.id, turn: 3 } });
    expect(byPath['a.md']!.changedBy?.prompt).toContain('write a.md A2');
    // asking for both: the changed one is refused by the host, never written
    const r = await sessions.snapshotRestore(s.id, first!.id, ['a.md', 'b.md']);
    expect(r.refused).toEqual(['a.md']);
    expect(r.deleted).toEqual(['b.md']);
    expect(read(folder, 'a.md')).toBe('A2');
    expect(existsSync(join(folder, 'b.md'))).toBe(false);
    expect(read(folder, 'keep.md')).toBe('untouched');
  });

  it('a hand edit after the turn is told apart from a later turn, and per-file skip leaves a file alone', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await send(s.id, 'look'); // a first turn has no "before" yet
    await send(s.id, 'write a.md A1; write b.md B1; write c.md C1');
    writeFileSync(join(folder, 'b.md'), 'by hand');
    const first = prompts(s.id)[1];
    const plan = await sessions.snapshotPlan(s.id, first!.id);
    const byPath = Object.fromEntries(plan.files.map((f) => [f.path, f]));
    expect(byPath['b.md']).toMatchObject({ status: 'changed', changedBy: { kind: 'hand' } });
    expect(byPath['a.md']!.status).toBe('ready');
    const r = await sessions.snapshotRestore(s.id, first!.id, ['a.md']); // skip c.md on purpose
    expect(r.deleted).toEqual(['a.md']);
    expect(existsSync(join(folder, 'a.md'))).toBe(false);
    expect(read(folder, 'c.md')).toBe('C1');
    expect(read(folder, 'b.md')).toBe('by hand');
  });

  it('a file changed again between the preview and the click is still refused', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await send(s.id, 'look'); // a first turn has no "before" yet
    await send(s.id, 'write a.md A1');
    const first = prompts(s.id)[1];
    expect((await sessions.snapshotPlan(s.id, first!.id)).files[0]!.status).toBe('ready');
    writeFileSync(join(folder, 'a.md'), 'edited after the preview');
    const r = await sessions.snapshotRestore(s.id, first!.id, ['a.md']);
    expect(r.refused).toEqual(['a.md']);
    expect(r.files).toBe(0);
    expect(read(folder, 'a.md')).toBe('edited after the preview');
    expect((await sessions.snapshotPlan(s.id, first!.id)).undo).toBeNull(); // nothing was done, nothing to undo
  });

  it('the undo is itself undoable, and refuses a file edited after the undo', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    writeFileSync(join(folder, 'a.md'), 'old');
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await send(s.id, 'look');
    await send(s.id, 'write a.md new; write b.md fresh');
    const second = prompts(s.id)[1]!;
    const r = await sessions.snapshotRestore(s.id, second.id, ['a.md', 'b.md']);
    expect(read(folder, 'a.md')).toBe('old');
    expect(existsSync(join(folder, 'b.md'))).toBe(false);
    const reasons = sessions.turnSnaps.store.entries(projectId).map((e) => e.reason);
    expect(reasons).toContain('before-restore'); // the pre-undo state is kept as a snapshot
    writeFileSync(join(folder, 'a.md'), 'edited after the undo');
    const u = await sessions.snapshotUndo(s.id, second.id, r.undoId);
    expect(u.refused).toEqual(['a.md']);
    expect(u.written).toEqual(['b.md']);
    expect(read(folder, 'a.md')).toBe('edited after the undo');
    expect(read(folder, 'b.md')).toBe('fresh');
    expect(sessions.messages(s.id, { limit: 500 }).messages.flatMap((m) => m.parts).some((p) => p.type === 'notice' && /Undid an undo/.test(p.title))).toBe(true);
  });

  it('a clean undo of the undo gives every file back, and the folder gets no new files', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    writeFileSync(join(folder, 'a.md'), 'old');
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await send(s.id, 'look');
    await send(s.id, 'write a.md new');
    const second = prompts(s.id)[1]!;
    const r = await sessions.snapshotRestore(s.id, second.id, ['a.md']);
    await sessions.snapshotUndo(s.id, second.id, r.undoId);
    expect(read(folder, 'a.md')).toBe('new');
    expect(listing(folder)).toEqual(['a.md']);
  });

  it('shows the diff of what undoing does to a file, and refuses a path outside the folder', async () => {
    const { projectId } = setup();
    enabled.add(projectId);
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await send(s.id, 'look'); // a first turn has no "before" yet
    await send(s.id, 'write a.md line1\\nline2\\n');
    await send(s.id, 'write a.md line1\\nCHANGED\\n');
    const second = prompts(s.id)[2]!;
    const d = await sessions.snapshotFileDiff(s.id, second.id, 'a.md');
    expect(d.binary).toBe(false);
    expect(d.patch).toMatch(/^@@/);
    expect(d.patch).toContain('-CHANGED');
    expect(d.patch).toContain('+line2');
    await expect(sessions.snapshotFileDiff(s.id, second.id, '../outside.txt')).rejects.toThrow();
  });

  it('IDX-1495: Discard never reaches a file outside the chat\'s folder (a worker\'s own worktree); nothing is restored', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    writeFileSync(join(folder, 'a.md'), 'old');
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await send(s.id, 'look');
    await send(s.id, 'write a.md new');
    const second = prompts(s.id)[1]!;
    const worker = join(folder, '..', 'worker-wt-fake-vault.mjs');
    await expect(sessions.snapshotRestore(s.id, second.id, ['a.md', worker])).rejects.toThrow(/not inside this chat/);
    expect(read(folder, 'a.md')).toBe('new');
  });

  it('a turn still running has no end to compare', async () => {
    const { projectId } = setup();
    enabled.add(projectId);
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await send(s.id, 'look');
    await sessions.send(s.id, { text: 'write a.md 1; hold' });
    await sessions.turnSnaps.settled();
    const plan = await sessions.snapshotPlan(s.id, prompts(s.id)[1]!.id);
    expect(plan).toMatchObject({ available: false, reason: SNAPSHOTS.copy.noEnd });
    await expect(sessions.snapshotRestore(s.id, prompts(s.id)[1]!.id, ['a.md'])).rejects.toThrow();
  });
});

describe('Why did this line change (IDX-684)', { timeout: 60_000 }, () => {
  const git = (cwd: string, ...args: string[]): void => {
    const r = spawnSync('git', ['-c', 'user.name=Real Person', '-c', 'user.email=real@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8' });
    if (r.status !== 0) throw new Error(`git ${args.join(' ')}: ${r.stderr}`);
  };
  const send = async (id: string, text: string): Promise<void> => { await sessions.send(id, { text }); await sessions.turnSnaps.settled(); };

  it('traces lines to the turn, to a hand edit, and to the project\'s own git; reads only', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    git(folder, 'init', '-q');
    writeFileSync(join(folder, 'f.txt'), 'one\ntwo\nthree\nfour\n');
    git(folder, 'add', '.');
    git(folder, 'commit', '-q', '-m', 'Add the first file');
    const headBefore = spawnSync('git', ['rev-parse', 'HEAD'], { cwd: folder, encoding: 'utf8' }).stdout;
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await send(s.id, 'look'); // a first turn has no "before" yet
    await send(s.id, 'sleep 400; write f.txt one\\nTWO\\nthree\\nfour\\n');
    writeFileSync(join(folder, 'f.txt'), 'ONE\nTWO\nthree\nfour\n'); // by hand, between turns
    await send(s.id, 'sleep 400; write f.txt ONE\\nTWO\\nTHREE\\nfour\\n');
    const [, first, second] = prompts(s.id);
    const why = (m: string, side: 'new' | 'old', line: number) => sessions.lineWhy(s.id, m, 'f.txt', side, line);
    // line 3 as turn 2 left it: turn 2 changed it
    const l3 = await why(second!.id, 'new', 3);
    expect(l3.kind).toBe('turn');
    expect(l3.turn).toMatchObject({ messageId: second!.id, number: 3, sessionId: s.id, chat: null });
    expect(l3.turn!.prompt).toContain('write f.txt ONE');
    expect(l3.turn!.explanation).toBe('ok.');
    // line 2: last changed by turn 1
    expect(await why(second!.id, 'new', 2)).toMatchObject({ kind: 'turn', turn: { messageId: first!.id, number: 2 } });
    // line 1: changed by hand between the turns
    expect((await why(second!.id, 'new', 1)).kind).toBe('outside');
    // line 4: older than every snapshot: the project's git answers
    const l4 = await why(second!.id, 'new', 4);
    expect(l4.kind).toBe('committed');
    expect(l4.commit).toMatchObject({ author: 'Real Person', summary: 'Add the first file' });
    // the old side: line 3 before turn 2 was still the committed "three"
    expect((await why(second!.id, 'old', 3)).kind).toBe('committed');
    // nothing was written to the project's git or the folder
    expect(spawnSync('git', ['rev-parse', 'HEAD'], { cwd: folder, encoding: 'utf8' }).stdout).toBe(headBefore);
    expect(listing(folder)).toEqual(['.git', 'f.txt']);
    expect(spawnSync('git', ['status', '--porcelain'], { cwd: folder, encoding: 'utf8' }).stdout.trim()).toBe('M f.txt');
  });

  it('a line of a file with no git at all is "nothing recorded" when it predates the snapshots; labs off answers off', async () => {
    const { projectId, folder } = setup();
    enabled.add(projectId);
    writeFileSync(join(folder, 'g.txt'), 'old line\n');
    const s = await sessions.create({ projectId, kind: 'gemini' });
    await send(s.id, 'look'); // a first turn has no "before" yet
    await send(s.id, 'sleep 200; write g.txt old line\\nnew line\\n');
    const only = prompts(s.id)[1];
    expect((await sessions.lineWhy(s.id, only!.id, 'g.txt', 'new', 1)).kind).toBe('none');
    expect((await sessions.lineWhy(s.id, only!.id, 'g.txt', 'new', 2)).kind).toBe('turn');
    enabled.delete(projectId);
    expect((await sessions.lineWhy(s.id, only!.id, 'g.txt', 'new', 2)).kind).toBe('off');
  });
});
