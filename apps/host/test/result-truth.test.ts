import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { SNAPSHOTS } from '@idx/protocol/config';
import type { SendInput } from '@idx/protocol/driver';
import { resultDetail, turnChecks } from '@idx/protocol/spoken';
import { afterEach, describe, expect, it } from 'vitest';
import { AttentionService } from '../src/attention/attention-service.js';
import { OutputsService } from '../src/outputs/outputs-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { makeTestEnv, seedProject, unlockedSecrets, type TestEnv } from './helpers.js';

/* ticket 1918: a result proves itself. What counts as passed, what counts as judged, and what Discard changes and hand-offs know. */

const ran = (command: string, failed = false) => ({ command, result: { failed } });

describe('what counts as a passed check', () => {
  it.each([
    ['pnpm test', false, 'passed'],
    ['cd app && pnpm test 2>&1', false, 'passed'],
    ['set -o pipefail; pnpm test | tail -5', false, 'passed'],
    ['pnpm test | tail -20', false, 'unknown'],
    ['pnpm test 2>&1 | tail -20', false, 'unknown'],
    ['pnpm test; echo done', false, 'unknown'],
    ['pnpm test || true', false, 'unknown'],
    ['pnpm test &', false, 'unfinished'],
    ['pnpm test && git commit -m x', true, 'unknown'],
    ['pnpm test', true, 'failed'],
    ['bash -lc "pnpm test"', false, 'passed'],
  ])('%s (failed=%s) is %s', (command, failed, state) => {
    const r = turnChecks([ran(command, failed)]);
    expect([...r.checks.map((c) => (c.ok ? 'passed' : 'failed')), ...r.unproven.map((c) => c.state)]).toEqual([state]);
  });

  it('a call with no result, a background call and a cut-off call are not finished', () => {
    for (const run of [{ command: 'pnpm test', result: null }, { ...ran('pnpm test'), background: true }, { command: 'pnpm test', result: { failed: true, output: 'Command timed out after 2m' } }]) {
      expect(turnChecks([run]).unproven).toMatchObject([{ id: 'tests', state: 'unfinished' }]);
    }
  });

  it('reading about a runner is no run; an edit after the run makes it stale; a failed pair names both', () => {
    expect(resultDetail('x', [ran('grep -r vitest .'), ran('pnpm add -D jest')])).toMatchObject({ checks: [], unproven: [] });
    expect(turnChecks([{ ...ran('pnpm test'), stale: true }]).unproven).toMatchObject([{ state: 'stale', ok: true }]);
    expect(turnChecks([ran('pnpm typecheck && pnpm test', true)]).checks).toEqual([{ id: 'tests+types', label: 'Tests or Types', ok: false }]);
  });
});

describe('seen is not judged', () => {
  let env: TestEnv;
  afterEach(() => env.cleanup());

  it('a look clears the unread mark and keeps the result, across a restart and a resume; dismiss judges it', () => {
    env = makeTestEnv();
    seedProject(env.deps.db);
    env.deps.db.prepare(`INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s1','p1','personal','claude','t','done',1,1,1)`).run();
    const s = { id: 's1', projectId: 'p1', status: 'done' as const };
    const a = new AttentionService(env.deps);
    a.sync(s, false);
    a.seen('s1');
    expect(new AttentionService(env.deps).list()).toMatchObject([{ kind: 'done', seen: true }]);
    a.sync({ ...s, status: 'idle' }, false);
    expect(a.list()).toMatchObject([{ kind: 'done', seen: true }]);
    a.markUnread(s);
    expect(a.list()[0]!.seen).toBeUndefined();
    a.seen('s1');
    a.sync({ ...s, status: 'working' }, false);
    expect(a.list()).toEqual([]);
    a.sync(s, false);
    expect(a.list()[0]!.seen).toBeUndefined();
  });
});

/** `write <file> <text>` changes a file with no tool event; `report <file>` names it in the turn's summary, as an edit tool would. */
class Fake extends FakeDriver {
  cwd = '';
  n = 0;
  override async start(opts: Parameters<FakeDriver['start']>[0]): Promise<void> { this.cwd = opts.cwd; await super.start(opts); }
  override async send(input: SendInput): Promise<{ messageId: string }> {
    const id = `u-${++this.n}`;
    const emit = this.events.emit.bind(this.events);
    const sessionId = this.sessionId;
    emit('message', { id, sessionId, role: 'user', parts: [{ type: 'text', text: input.text }], ts: Date.now() });
    emit('status', { status: 'working' });
    await new Promise((r) => setTimeout(r, 1500));
    const said: string[] = [];
    for (const line of input.text.split(';').map((x) => x.trim())) {
      const w = /^write (\S+) (.*)$/.exec(line);
      const sent = /^send (\S+)$/.exec(line);
      const rep = /^report (\S+)$/.exec(line);
      if (w) writeFileSync(join(this.cwd, w[1]!), w[2]!);
      if (rep) said.push(rep[1]!);
      if (sent) {
        emit('message', { id: `c-${id}`, sessionId, role: 'assistant', parts: [{ type: 'tool_use', id: `tu-${id}`, name: 'SendUserFile', input: { files: [sent[1]!] } }], ts: Date.now() });
        emit('message', { id: `r-${id}`, sessionId, role: 'tool', parts: [{ type: 'tool_result', id: `tu-${id}`, output: 'sent', isError: false }], ts: Date.now() });
      }
    }
    if (said.length > 0) emit('message', { id: `sum-${id}`, sessionId, role: 'system', parts: [{ type: 'files_changed', files: said.map((f) => ({ path: join(this.cwd, f), add: 1, del: 0 })) }], ts: Date.now() });
    emit('status', { status: 'done', attention: 'done' });
    return { messageId: id };
  }
}

describe('the files of a reply', { timeout: 60_000 }, () => {
  let env: TestEnv;
  let sessions: SessionService;
  afterEach(async () => { await sessions.stopAll(); await sessions.turnSnaps.settled(); env.cleanup(); });

  it('lists command-made files, discards from the reply row and tells the agent; a sent file outside the folder is kept and shown live', async () => {
    env = makeTestEnv();
    const profiles = new ProfileService(env.deps, unlockedSecrets(env.deps));
    const projects = new ProjectService(env.deps);
    const folder = join(env.root, 'work');
    const scratch = join(env.root, 'scratch');
    mkdirSync(folder);
    mkdirSync(scratch);
    sessions = new SessionService({
      ...env.deps, projects, profiles, attention: new AttentionService(env.deps), home: env.root,
      labs: { allows: (lab) => lab === SNAPSHOTS.labId },
      drivers: { gemini: (id) => new Fake(id, { kind: 'gemini' }) },
    });
    const outputs = new OutputsService({ db: env.deps.db, dataDir: env.deps.paths.root, now: env.deps.now, log: () => undefined });
    sessions.keepOutputs = (...args) => outputs.keep(...args);
    writeFileSync(join(folder, 'a.md'), 'v1');
    const report = join(scratch, 'report.md');
    writeFileSync(report, 'first draft');
    const s = await sessions.create({ projectId: projects.create({ path: folder }).id, kind: 'gemini' });
    await sessions.send(s.id, { text: `write a.md v2; report a.md; write made.md by-a-command; send ${report}` });
    const list = () => sessions.messages(s.id, { limit: 100 }).messages.flatMap((m) => m.parts.flatMap((p) => (p.type === 'files_changed' ? p.files : [])));
    await expect.poll(() => list().length, { timeout: 20_000 }).toBe(2);
    expect(list().map((f) => f.found === true)).toEqual([false, true]);

    writeFileSync(report, 'corrected');
    const row = outputs.list().find((f) => f.name === 'report.md')!;
    expect(outputs.preview(row.id)).toMatchObject({ text: 'corrected', madeBy: { messageId: 'c-u-1' } });

    const plan = await sessions.snapshotPlan(s.id, 'sum-u-1');
    expect(plan.messageId).toBe('sum-u-1');
    // Only what the turn's own edit tools wrote starts ticked.
    expect(plan.files.map((f) => `${f.path}:${f.unsure === true}`).sort()).toEqual(['a.md:false', 'made.md:true']);
    await sessions.snapshotRestore(s.id, 'sum-u-1', plan.files.map((f) => f.path));
    expect(readFileSync(join(folder, 'a.md'), 'utf8')).toBe('v1');
    expect(sessions.review.pendingNote(s.id)?.text).toContain('a.md: put back');
    expect((await sessions.fileState(s.id)).join('\n')).toContain('now the same as before it (undone or reverted): a.md, made.md');
  });
});
