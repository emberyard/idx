import { appendFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { AttentionService } from '../src/attention/attention-service.js';
import { ProfileService } from '../src/profiles/profile-service.js';
import { ProjectService } from '../src/projects/project-service.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { SessionService } from '../src/sessions/session-service.js';
import { TerminalAgents, type TaskPart } from '../src/sessions/terminal-agents.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';

/** Ticket 1986: a chat that stays in its terminal lists its agents and shows its changed files. */
const j = (o: unknown): string => `${JSON.stringify(o)}\n`;
const at = (ms: number): string => new Date(ms).toISOString();

describe('the agents under a terminal chat', () => {
  const dir = mkdtempSync(join(tmpdir(), 'idx-term-agents-'));
  afterEach(() => { rmSync(dir, { recursive: true, force: true }); });

  it('lists what was launched and each workflow agent, and ends them when reported done or the terminal goes', async () => {
    const rows = new Map<string, TaskPart>();
    const agents = new TerminalAgents({ now: () => 9000, put: (_chat, t) => { rows.set(t.taskId, t); } });
    const read = () => agents.read('chat', dir, 'c1', 1000);
    const run = join(dir, 'c1', 'subagents', 'workflows', 'wf_1');
    mkdirSync(run, { recursive: true });
    const launch = (result: unknown, ts: number, call: string) => j({ type: 'user', timestamp: at(ts), toolUseResult: result, message: { role: 'user', content: [{ type: 'tool_result', tool_use_id: call }] } });
    const main = join(dir, 'c1.jsonl');
    writeFileSync(main, launch({ status: 'async_launched', agentId: 'old', description: 'before the stay' }, 10, 't0')
      + launch({ status: 'async_launched', agentId: 'a1', description: 'Look around' }, 2000, 't1')
      + launch({ status: 'async_launched', taskType: 'local_workflow', taskId: 'w1', runId: 'wf_1', workflowName: 'sweep' }, 2000, 't2'));
    writeFileSync(join(run, 'journal.jsonl'), j({ type: 'started', agentId: 'k1', label: 'build' }) + j({ type: 'started', agentId: 'k2', label: 'check' }));
    await read();
    expect([...rows.keys()]).toEqual(['a1', 'w1', 'k1', 'k2']);
    expect(rows.get('a1')).toMatchObject({ toolUseId: 't1', status: 'running', description: 'Look around' });
    expect(rows.get('k1')).toMatchObject({ parentTaskId: 'w1', taskType: 'local_agent', description: 'build' });

    appendFileSync(join(run, 'journal.jsonl'), j({ type: 'result', agentId: 'k1' }));
    await read();
    expect(rows.get('k1')?.status).toBe('completed');
    expect(agents.running('chat').map((t) => t.taskId)).toEqual(['a1', 'w1', 'k2']);

    appendFileSync(main, j({ type: 'queue-operation', operation: 'enqueue', timestamp: at(3000), content: '<task-notification>\n<task-id>w1</task-id>\n<status>completed</status>\n</task-notification>' }));
    await read();
    expect([rows.get('w1')?.status, rows.get('k2')?.status]).toEqual(['completed', 'completed']);

    await agents.end('chat', 'the terminal closed');
    expect(rows.get('a1')).toMatchObject({ status: 'stopped', error: 'the terminal closed' });
    expect(agents.has('chat')).toBe(false);
  });
});

describe('a terminal chat in the session service', () => {
  let env: TestEnv;
  let sessions: SessionService;
  const watched: string[] = [];
  let secrets: ReturnType<typeof unlockedSecrets>;
  const make = (): SessionService => {
    const profiles = new ProfileService(env.deps, secrets);
    const s = new SessionService({
      ...env.deps, projects: new ProjectService(env.deps), profiles, attention: new AttentionService(env.deps),
      claudeSessions: { listSessions: (async () => []) as never, getSessionInfo: (async () => undefined) as never, getSessionMessages: (async () => []) as never },
      drivers: { claude: (id) => new FakeDriver(id, { now: env.deps.now }) },
      terminalUsage: { watched: () => false, watch: async (id) => { watched.push(id); }, unwatch: () => undefined },
    });
    s.setHandoffTerminals({ close: () => undefined, has: () => true });
    return s;
  };
  afterEach(async () => { await sessions.stopAll(); env.cleanup(); });

  it('shows the files a turn changed, and watches again after a restart', async () => {
    env = makeTestEnv();
    secrets = unlockedSecrets(env.deps);
    sessions = make();
    const projectId = new ProjectService(env.deps).create({ path: env.root }).id;
    const s = await sessions.create({ projectId, kind: 'claude', deferStart: true });
    await sessions.pauseForHandoff(s.id, 'term-1');
    const put = env.deps.db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
    put.run('p1', s.id, 'user', JSON.stringify([{ type: 'text', text: 'change it' }]), 10);
    put.run('r1', s.id, 'assistant', JSON.stringify([{ type: 'tool_use', id: 'e1', name: 'Write', input: { file_path: join(env.root, 'a.txt'), content: 'one\ntwo\n' } }]), 11);
    put.run('tool:e1', s.id, 'tool', JSON.stringify([{ type: 'tool_result', id: 'e1', output: 'ok', isError: false }]), 12);
    sessions.terminalSignal('term-1', { kind: 'done' });
    await expect.poll(() => sessions.messages(s.id, {}).messages.flatMap((m) => m.parts).find((p) => p.type === 'files_changed'))
      .toMatchObject({ files: [{ path: join(env.root, 'a.txt'), add: 2, del: 0 }] });

    await sessions.stopAll();
    watched.length = 0;
    sessions = make();
    expect(watched).toEqual([s.id]);
  });
});
