import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { EVENT_FEED } from '@idx/protocol/config-event-feed';
import { LABS } from '@idx/protocol/config';
import { parseFeed, summarizeDay, FIELDS, type FeedEvent } from '@idx/protocol/event-feed';
import { localDay } from '@idx/protocol/observability';
import { openDatabase, type Db } from '../src/db/database.js';
import { EventFeed } from '../src/events/event-feed.js';
import { CliBridge } from '../src/cli-bridge/cli-bridge-service.js';
import { CallerIdentity } from '../src/cli-bridge/orchestrate.js';
import { SettingsService } from '../src/settings/settings-service.js';

const T0 = new Date(2026, 11, 13, 10).getTime(); // 13 Dec 2026, 10:00 local
const DAY = localDay(T0);
const MIN = 60_000;
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
/** Words that must never reach the file or a tool answer. */
const SECRETS = ['SECRET-PROMPT', 'SECRET-ANSWER', 'SECRET-CMD', 'SECRET-OUTPUT', 'SECRET-CONTENT', 'SECRET-PERM', 'SECRET-SUMMARY', 'SECRET-ERROR', 'SECRET-STACK', 'SECRET-LIMIT', 'SECRET-TITLE', 'sk-ant-api03-abcdefghijklmnopqrstuvwxyz', 'SECRET-THINKING', 'SECRET-TASK'];

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function rig(opts: { tracking?: () => boolean; lab?: () => boolean; db?: Db; root?: string; clock?: { t: number } } = {}) {
  const root = opts.root ?? mkdtempSync(join(tmpdir(), 'idx-events-'));
  if (!opts.root) dirs.push(root);
  const db = opts.db ?? openDatabase(':memory:');
  const clock = opts.clock ?? { t: T0 };
  const logs: string[] = [];
  const feed = new EventFeed({
    db, now: () => clock.t, root, log: (m) => { logs.push(m); }, timers: false,
    settings: { get: () => ({ usageTracking: opts.tracking ? opts.tracking() : true }) },
    labOn: opts.lab, approvalsFile: join(root, 'approvals.jsonl'), errorsFile: join(root, 'diagnostics', 'errors.jsonl'),
  });
  return { db, root, clock, feed, logs, file: (day = DAY) => feed.fileOf(day) };
}

/** One of every record the feed reads, each with text in the places the feed must never copy. */
function seed(db: Db, root: string, at = T0): void {
  db.prepare("INSERT OR IGNORE INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('11111111-1111-4111-8111-111111111111', 'Proj', '/work/p1', 'repo', 1, 1)").run();
  db.prepare("INSERT OR IGNORE INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('22222222-2222-4222-8222-222222222222', 'Other', '/work/p2', 'repo', 1, 1)").run();
  db.prepare("INSERT OR IGNORE INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s1', '11111111-1111-4111-8111-111111111111', 'personal', 'claude', 'SECRET-TITLE IDX-1', 'idle', ?, ?, ?)").run(at - 60 * MIN, at, at + 30 * MIN);
  db.prepare("INSERT OR IGNORE INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s2', '22222222-2222-4222-8222-222222222222', 'personal', 'gemini', 'g', 'idle', ?, ?, ?)").run(at - 60 * MIN, at, at + 30 * MIN);
  const msg = db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)');
  msg.run(`m1-${at}`, 's1', 'user', JSON.stringify([{ type: 'text', text: 'SECRET-PROMPT sk-ant-api03-abcdefghijklmnopqrstuvwxyz' }]), at);
  msg.run(`m2-${at}`, 's1', 'assistant', JSON.stringify([
    { type: 'thinking', text: 'SECRET-THINKING' },
    { type: 'text', text: 'SECRET-ANSWER' },
    { type: 'tool_use', id: `tu-test-${at}`, name: 'Bash', input: { command: 'cd /work/p1 && pnpm test -- --run SECRET-CMD', description: 'SECRET-CMD' } },
    { type: 'tool_use', id: `tu-edit-${at}`, name: 'Edit', input: { file_path: '/work/p1/src/a.ts', old_string: 'x', new_string: 'SECRET-CONTENT' } },
    { type: 'tool_use', id: `tu-out-${at}`, name: 'Write', input: { file_path: '/etc/SECRET-CONTENT.txt', content: 'SECRET-CONTENT' } },
    { type: 'tool_use', id: `tu-commit-${at}`, name: 'Bash', input: { command: 'git commit -m "SECRET-CMD"' } },
    { type: 'tool_use', id: `tu-read-${at}`, name: 'Read', input: { file_path: '/work/p1/SECRET-CONTENT.md' } },
    { type: 'tool_use', id: `tu-running-${at}`, name: 'Bash', input: { command: 'sleep 100' } },
  ]), at + MIN);
  msg.run(`m3-${at}`, 's1', 'user', JSON.stringify([
    { type: 'tool_result', id: `tu-test-${at}`, output: 'SECRET-OUTPUT 3 failed', isError: true },
    { type: 'tool_result', id: `tu-edit-${at}`, output: 'SECRET-OUTPUT', isError: false },
    { type: 'tool_result', id: `tu-out-${at}`, output: 'SECRET-OUTPUT', isError: false },
    { type: 'tool_result', id: `tu-commit-${at}`, output: 'SECRET-OUTPUT', isError: false },
    { type: 'tool_result', id: `tu-read-${at}`, output: 'SECRET-OUTPUT', isError: false },
  ]), at + 2 * MIN);
  msg.run(`m4-${at}`, 's1', 'system', JSON.stringify([{ type: 'task', taskId: 'k1', taskType: 'local_agent', description: 'SECRET-TASK', status: 'completed', background: false, startedAt: at, summary: 'SECRET-TASK' }]), at + 3 * MIN);
  db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, model, account_id, in_total, cache_read, cache_write, out, cost_usd, cost_source, duration_ms, session_id, project_id, ticket_key)
    VALUES (?, 'turn', ?, ?, 'claude', 'chat', 'claude-test-1', 'personal', 1000, 200, 50, 300, 0.25, 'cli', 4000, 's1', ?, 'IDX-1')`).run(`turn:m2-${at}`, at + MIN, localDay(at + MIN), P1);
  db.prepare(`INSERT INTO usage_events (id, kind, ts, day, cli, origin, model, account_id, in_total, out, cost_usd, cost_source, session_id, project_id)
    VALUES (?, 'turn', ?, ?, 'gemini', 'chat', 'gemini-x', 'personal', 10, 5, NULL, 'none', 's2', ?)`).run(`turn:g-${at}`, at + 2 * MIN, localDay(at + 2 * MIN), P2);
  db.prepare("INSERT INTO usage_events (id, kind, feature_id, ts, day, origin, cost_source) VALUES (?, 'open', 'palette.open', ?, ?, 'chat', 'none')").run(`open:${at}`, at, localDay(at));
  const span = db.prepare('INSERT INTO time_spans (id, kind, start_ts, end_ts, hb_ts, day, project_id, session_id, cli, ticket_key, window_id, basis, cause, end_cause) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)');
  span.run(`a1-${at}`, 'agent', at, at + 5 * MIN, at + 5 * MIN, localDay(at), P1, 's1', 'claude', 'IDX-1', null, 'exact', null, 'done');
  span.run(`w1-${at}`, 'wait', at + 5 * MIN, at + 7 * MIN, at + 7 * MIN, localDay(at), P1, 's1', 'claude', 'IDX-1', null, 'exact', 'permission', 'answered');
  span.run(`f1-${at}`, 'focus', at, at + 9 * MIN, at + 9 * MIN, localDay(at), P1, 's1', 'claude', null, 'win-SECRET', 'exact', null, null);
  span.run(`g1-${at}`, 'gap', at - 30 * MIN, at - 10 * MIN, at - 10 * MIN, localDay(at), null, null, null, null, null, 'exact', 'closed', null);
  span.run(`g2-${at}`, 'gap', at + 20 * MIN, at + 25 * MIN, at + 25 * MIN, localDay(at), null, null, null, null, null, 'exact', 'idle', null);
  span.run(`a2-${at}`, 'agent', at + 8 * MIN, null, at + 9 * MIN, localDay(at), P1, 's1', 'claude', null, null, 'exact', null, null); // still open: no line yet
  const perm = db.prepare('INSERT INTO permissions (id, session_id, tool, input, resolved_as, ts) VALUES (?, ?, ?, ?, ?, ?)');
  perm.run(`perm1-${at}`, 's1', 'Bash', JSON.stringify({ command: 'rm -rf SECRET-PERM' }), 'allow', at + 5 * MIN);
  perm.run(`perm2-${at}`, 's1', 'AskUserQuestion', JSON.stringify({ questions: [{ question: 'SECRET-PERM' }] }), null, at + 6 * MIN);
  appendFileSync(join(root, 'approvals.jsonl'), `${JSON.stringify({ id: `perm1-${at}`, ts: at + 5 * MIN, sessionId: 's1', tool: 'Bash', summary: 'SECRET-SUMMARY', level: 'caution', ruleId: 'r', reason: 'SECRET-SUMMARY', outcome: 'you-allowed' })}\n`);
  db.prepare('INSERT INTO job_history (id, session_id, project_id, kind, task_type, start_ts, end_ts, outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(`k1-${at}`, 's1', P1, 'sdk', 'local_agent', at, at + 3 * MIN, 'completed');
  db.prepare('INSERT INTO job_history (id, session_id, project_id, kind, task_type, start_ts, end_ts, outcome) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(`k2-${at}`, 's1', P1, 'detached', null, at, at + 4 * MIN, 'ended');
  // A limit hit (rare: a fixture).
  db.prepare("INSERT OR REPLACE INTO limit_resumes (session_id, project_id, profile_id, kind, reset_at, text, state, source, since) VALUES ('s2', '22222222-2222-4222-8222-222222222222', 'personal', 'gemini', ?, 'SECRET-LIMIT', 'waiting', 'auto', ?)").run(at + 60 * MIN, at + 10 * MIN);
  // Error records: an ordinary error and a crash (rare: fixtures), plus a repeat "bump" line and a torn line.
  mkdirSync(join(root, 'diagnostics'), { recursive: true });
  appendFileSync(join(root, 'diagnostics', 'errors.jsonl'), [
    JSON.stringify({ id: `e1-${at}`, ts: at + 11 * MIN, count: 1, version: '1', component: 'host', kind: 'rpc', message: 'SECRET-ERROR', stack: 'SECRET-STACK', context: { sessionId: 's1' } }),
    JSON.stringify({ id: `e2-${at}`, ts: at + 12 * MIN, count: 1, version: '1', component: 'crash', kind: 'gone', message: 'SECRET-ERROR renderer gone', context: {} }),
    JSON.stringify({ bump: `e1-${at}`, ts: at + 13 * MIN, n: 4 }),
    '{"id":"torn',
  ].join('\n') + '\n');
}

const fileLines = (path: string): FeedEvent[] => (existsSync(path) ? parseFeed(readFileSync(path, 'utf8')) : []);

describe('event feed (IDX-1716)', () => {
  it('the Labs row and the config agree on the switch id and it ships On', () => {
    const row = LABS.features.find((f) => f.id === EVENT_FEED.labId);
    expect(row?.ships).toBe('on');
  });

  it('writes one line per stored record, with the common fields, under the local day of its time', () => {
    const r = rig();
    seed(r.db, r.root);
    r.clock.t = T0 + 30 * MIN;
    expect(r.feed.flush()).toBeGreaterThan(0);
    const lines = fileLines(r.file());
    const kinds = lines.map((e) => e.kind).sort();
    expect(kinds).toEqual([
      'agent.work', 'approval.answered', 'approval.asked', 'approval.asked', 'crash', 'error', 'file.change', 'file.change', 'git.commit',
      'idx.closed', 'job', 'limit.hit', 'subagent', 'test', 'tool', 'turn', 'turn', 'wait',
    ].sort());
    for (const e of lines) {
      expect(e.v).toBe(EVENT_FEED.schema);
      expect(Object.keys(e).sort()).toEqual(['v', 'id', 'kind', 'ts', 'projectId', 'chatId', 'cli', 'accountId', ...FIELDS[e.kind]].sort());
      expect(localDay(Date.parse(e.ts))).toBe(DAY);
    }
    const by = (k: string) => lines.filter((e) => e.kind === k);
    expect(by('turn').find((e) => e.cli === 'claude')).toMatchObject({ projectId: P1, chatId: 's1', accountId: 'personal', model: 'claude-test-1', tokensIn: 1000, tokensOut: 300, cacheRead: 200, costUsd: 0.25, costSource: 'cli', durationMs: 4000, ticket: 'IDX-1' });
    // Not reported stays null, never 0.
    expect(by('turn').find((e) => e.cli === 'gemini')).toMatchObject({ costUsd: null, costSource: 'none', cacheRead: null, reasoning: null });
    expect(by('test')[0]).toMatchObject({ tool: 'Bash', ok: false, durationMs: MIN, chatId: 's1', projectId: P1, cli: 'claude' });
    expect(by('git.commit')[0]).toMatchObject({ ok: true });
    expect(by('file.change').map((e) => e.file)).toEqual(expect.arrayContaining(['src/a.ts', null]));
    expect(by('wait')[0]).toMatchObject({ cause: 'permission', clearedBy: 'answered', durationMs: 2 * MIN });
    expect(by('agent.work')).toHaveLength(1); // the open span has no line yet
    expect(by('approval.answered')[0]).toMatchObject({ answer: 'allow', by: 'you', level: 'caution', tool: 'Bash' });
    expect(by('subagent')[0]).toMatchObject({ outcome: 'completed', durationMs: 3 * MIN, taskType: 'local_agent' });
    expect(by('limit.hit')[0]).toMatchObject({ chatId: 's2', projectId: P2, cli: 'gemini', resetAt: new Date(T0 + 60 * MIN).toISOString() });
    expect(by('crash')[0]).toMatchObject({ component: 'crash', errorKind: 'gone' });
    expect(by('error')[0]).toMatchObject({ component: 'host', errorKind: 'rpc', chatId: 's1', projectId: P1 });
    expect(by('idx.closed')[0]).toMatchObject({ durationMs: 20 * MIN });
  });

  it('privacy: no message text, prompt, tool input or output, file contents, title, window id or secret reaches the file or the tools', async () => {
    const r = rig();
    seed(r.db, r.root);
    r.clock.t = T0 + 30 * MIN;
    r.feed.flush();
    const text = readFileSync(r.file(), 'utf8');
    for (const s of SECRETS) expect(text, s).not.toContain(s);
    expect(text).not.toContain('win-');
    expect(text).not.toContain('/work/p1'); // paths only project-relative
    expect(text).not.toContain('"focus"'); // focus is never a line
    const tools = JSON.stringify(r.feed.events({ day: DAY, limit: 500 })) + JSON.stringify(r.feed.summary(DAY));
    for (const s of SECRETS) expect(tools, s).not.toContain(s);
    // Through the agent tool server too.
    const bridge = bridgeFor(r);
    const out = JSON.stringify(await bridge.call('idx_events', { day: DAY, limit: 200 })) + JSON.stringify(await bridge.call('idx_day_summary', { day: DAY }));
    for (const s of SECRETS) expect(out, s).not.toContain(s);
  });

  it('file == tools: idx_events returns the file lines and idx_day_summary the numbers computed from them', async () => {
    const r = rig();
    seed(r.db, r.root);
    r.clock.t = T0 + 30 * MIN;
    const bridge = bridgeFor(r);
    const ev = await bridge.call('idx_events', { day: DAY, limit: 200 });
    expect(ev.ok, JSON.stringify(ev)).toBe(true);
    const file = fileLines(r.file());
    expect(file.length).toBeGreaterThan(10);
    const data = (ev as { data: { events: FeedEvent[]; total: number } }).data;
    expect(data.events).toEqual(file);
    expect(data.total).toBe(file.length);
    const sum = await bridge.call('idx_day_summary', { day: DAY });
    expect(sum.ok).toBe(true);
    const s = (sum as { data: Record<string, unknown> }).data;
    expect(s).toEqual({ on: true, ...JSON.parse(JSON.stringify(summarizeDay(DAY, file))) });
    // And the numbers are the ones seeded.
    const t = (s as { totals: Record<string, unknown> }).totals;
    expect(t).toMatchObject({
      turns: 2, toolCalls: 5, toolFailed: 1, tests: 1, testsFailed: 1, commits: 1, fileChanges: 2, approvalsAsked: 2, approvalsAnswered: 1, approvalsByYou: 1,
      waits: 1, waitingOnYouMs: 2 * MIN, agentWorkingMs: 5 * MIN, tokensIn: 1010, tokensOut: 305, cacheRead: 200, costUsd: 0.25, unpricedTurns: 1,
      subagents: 1, jobs: 1, limitHits: 1, errors: 1, crashes: 1, closedMs: 20 * MIN,
    });
    const byCli = (s as { byCli: Array<{ cli: string | null; turns: number; costUsd: number | null }> }).byCli;
    expect(byCli.find((x) => x.cli === 'gemini')).toMatchObject({ turns: 1, costUsd: null });
    // Filters and pages read the same lines.
    const tests = await bridge.call('idx_events', { day: DAY, kinds: ['test', 'build'] });
    expect((tests as { data: { events: FeedEvent[] } }).data.events.map((e) => e.id)).toEqual(file.filter((e) => e.kind === 'test').map((e) => e.id));
    const p2 = await bridge.call('idx_events', { day: DAY, projectId: P2 });
    expect((p2 as { data: { events: FeedEvent[] } }).data.events.every((e) => e.projectId === P2)).toBe(true);
    const page1 = (await bridge.call('idx_events', { day: DAY, limit: 3 })) as { data: { events: FeedEvent[]; nextCursor: string } };
    const page2 = (await bridge.call('idx_events', { day: DAY, limit: 3, cursor: page1.data.nextCursor })) as { data: { events: FeedEvent[] } };
    expect([...page1.data.events, ...page2.data.events]).toEqual(file.slice(0, 6));
    const range = (await bridge.call('idx_events', { since: T0, until: T0 + 6 * MIN, limit: 200 })) as { data: { events: FeedEvent[] } };
    expect(range.data.events).toEqual(file.filter((e) => Date.parse(e.ts) >= T0 && Date.parse(e.ts) < T0 + 6 * MIN));
  });

  it('scope: a chat held to its own project never reads another project, by project or by chat; an unscoped caller sees all', async () => {
    const r = rig();
    seed(r.db, r.root);
    r.clock.t = T0 + 30 * MIN;
    r.db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('lead', ?, 'personal', 'claude', 'l', 'idle', 1, 1, 1)").run(P1);
    const bridge = bridgeFor(r, { lead: P1 });
    const refused = async (tool: string, args: Record<string, unknown>) => {
      const res = await bridge.call(tool, args, 'lead');
      expect(res.ok, `${tool} ${JSON.stringify(args)}`).toBe(false);
      expect((res as { code?: string }).code).toBe('not_allowed');
    };
    await refused('idx_events', { day: DAY, projectId: P2 });
    await refused('idx_events', { day: DAY, chatId: 's2' });
    await refused('idx_day_summary', { day: DAY, projectId: P2 });
    // idx_day_summary takes no chat id at all (strict input).
    expect(((await bridge.call('idx_day_summary', { day: DAY, chatId: 's2' }, 'lead')) as { code?: string }).code).toBe('bad_input');
    // With no project named, the scope is applied: only its own project's lines and numbers.
    const own = (await bridge.call('idx_events', { day: DAY, limit: 200 }, 'lead')) as { ok: boolean; data: { events: FeedEvent[] } };
    expect(own.ok).toBe(true);
    expect(own.data.events.length).toBeGreaterThan(0);
    expect(own.data.events.every((e) => e.projectId === P1)).toBe(true);
    const ownChat = (await bridge.call('idx_events', { day: DAY, chatId: 's1' }, 'lead')) as { ok: boolean };
    expect(ownChat.ok).toBe(true);
    const sum = (await bridge.call('idx_day_summary', { day: DAY }, 'lead')) as { data: { byProject: Array<{ projectId: string }> } };
    expect(sum.data.byProject.map((x) => x.projectId)).toEqual([P1]);
    // IDX-1836: an ordinary chat defaults to its own project; allProjects, a named project or a named chat widens it.
    const dflt = (await bridge.call('idx_events', { day: DAY, limit: 200 }, 's1')) as { data: { events: FeedEvent[] } };
    expect(dflt.data.events.every((e) => e.projectId === P1)).toBe(true);
    // A caller that asks for every project sees every project and any chat.
    const all = (await bridge.call('idx_events', { day: DAY, limit: 200, allProjects: true }, 's1')) as { data: { events: FeedEvent[] } };
    expect(new Set(all.data.events.map((e) => e.projectId))).toEqual(new Set([P1, P2, null]));
    expect(((await bridge.call('idx_events', { day: DAY, chatId: 's2' }, 's1')) as { ok: boolean }).ok).toBe(true);
    expect(((await bridge.call('idx_day_summary', { day: DAY, projectId: P2 }, 's1')) as { ok: boolean }).ok).toBe(true);
    // A caller that only CLAIMS to be the Team Lead (no valid token) skips the verified-chat check, but its claim still holds it to that project.
    const claimed = bridgeFor(r, { lead: P1 }, new CallerIdentity(r.db));
    for (const args of [{ day: DAY, projectId: P2 }, { day: DAY, chatId: 's2' }]) {
      const res = await claimed.call('idx_events', args, 'lead', 'bad-token');
      expect((res as { code?: string }).code, JSON.stringify(args)).toBe('not_allowed');
    }
    expect(((await claimed.call('idx_day_summary', { day: DAY, projectId: P2 }, 'lead', 'bad-token')) as { code?: string }).code).toBe('not_allowed');
  });

  it('append-only across a restart: nothing written twice, a past line never changes, a torn tail is closed and its line written again', () => {
    const r = rig();
    seed(r.db, r.root);
    r.clock.t = T0 + 30 * MIN;
    r.feed.flush();
    const first = readFileSync(r.file(), 'utf8');
    // A new host on the same data: the start pass writes nothing new.
    const again = rig({ db: r.db, root: r.root, clock: r.clock });
    again.feed.start();
    expect(readFileSync(r.file(), 'utf8')).toBe(first);
    // A crash mid-write left half a line; the next pass closes it and writes the new events whole.
    appendFileSync(r.file(), '{"v":1,"id":"half');
    r.clock.t = T0 + 40 * MIN;
    r.db.prepare('INSERT INTO permissions (id, session_id, tool, input, resolved_as, ts) VALUES (?, ?, ?, ?, ?, ?)').run('perm3', 's1', 'Bash', '{}', null, T0 + 35 * MIN);
    expect(again.feed.flush()).toBe(1);
    const after = readFileSync(r.file(), 'utf8');
    expect(after.startsWith(first)).toBe(true);
    expect(after.slice(first.length)).toMatch(/^\{"v":1,"id":"half\n\{.*"approval\.asked:perm3".*\}\n$/);
    expect(fileLines(r.file()).filter((e) => e.id === 'approval.asked:perm3')).toHaveLength(1);
    // A resolved approval adds its answered line; the asked line above stays as it was.
    r.db.prepare("UPDATE permissions SET resolved_as = 'deny' WHERE id = 'perm3'").run();
    again.feed.flush();
    const last = readFileSync(r.file(), 'utf8');
    expect(last.startsWith(after)).toBe(true);
    expect(fileLines(r.file()).find((e) => e.id === 'approval.answered:perm3')).toMatchObject({ answer: 'deny', by: null });
    // Files are only appended: no other file appears and no line is removed.
    expect(readdirSync(join(r.root, EVENT_FEED.dir))).toEqual([`${DAY}.jsonl`]);
  });

  it('Record usage off = no file and the tools say off; back on = only what happens from then', async () => {
    let tracking = false;
    const r = rig({ tracking: () => tracking });
    seed(r.db, r.root);
    r.clock.t = T0 + 30 * MIN;
    expect(r.feed.flush()).toBe(0);
    expect(existsSync(join(r.root, EVENT_FEED.dir))).toBe(false);
    const bridge = bridgeFor(r);
    const off = (await bridge.call('idx_events', { day: DAY })) as { ok: boolean; data: { on: boolean; events: unknown[] } };
    expect(off.data).toMatchObject({ on: false, events: [] });
    expect(((await bridge.call('idx_day_summary', { day: DAY })) as { data: { on: boolean } }).data.on).toBe(false);
    // Back on: what happened while it was off is not filled in; a new record is written.
    tracking = true;
    r.clock.t = T0 + 31 * MIN;
    expect(r.feed.flush()).toBe(0);
    r.db.prepare('INSERT INTO permissions (id, session_id, tool, input, resolved_as, ts) VALUES (?, ?, ?, ?, ?, ?)').run('perm9', 's1', 'Bash', '{}', null, T0 + 32 * MIN);
    r.clock.t = T0 + 33 * MIN;
    expect(r.feed.flush()).toBe(1);
    expect(fileLines(r.file()).map((e) => e.id)).toEqual(['approval.asked:perm9']);
  });

  it('the Labs switch Off writes nothing and deletes nothing', () => {
    let lab = true;
    const r = rig({ lab: () => lab });
    seed(r.db, r.root);
    r.clock.t = T0 + 30 * MIN;
    r.feed.flush();
    const before = readFileSync(r.file(), 'utf8');
    lab = false;
    r.db.prepare('INSERT INTO permissions (id, session_id, tool, input, resolved_as, ts) VALUES (?, ?, ?, ?, ?, ?)').run('perm8', 's1', 'Bash', '{}', null, T0 + 31 * MIN);
    r.clock.t = T0 + 32 * MIN;
    expect(r.feed.flush()).toBe(0);
    expect(readFileSync(r.file(), 'utf8')).toBe(before);
    expect(r.feed.events({ day: DAY }).on).toBe(false);
  });

  it('a late record of an earlier day goes to that day\'s file; a record outside the look-back is left alone', () => {
    const r = rig();
    seed(r.db, r.root);
    r.clock.t = T0 + 30 * MIN;
    r.feed.flush();
    // Next day: a span that a crash closed yesterday evening (ended at its last heartbeat) shows up.
    const yesterdayEvening = T0 + 10 * 60 * MIN;
    r.clock.t = T0 + 24 * 60 * MIN;
    r.db.prepare("INSERT INTO time_spans (id, kind, start_ts, end_ts, hb_ts, day, project_id, session_id, cli, basis, closed_by_restart) VALUES ('late', 'agent', ?, ?, ?, ?, '11111111-1111-4111-8111-111111111111', 's1', 'claude', 'exact', 1)").run(yesterdayEvening - MIN, yesterdayEvening, yesterdayEvening, DAY);
    r.feed.flush();
    expect(fileLines(r.file()).filter((e) => e.id === 'work:late')).toHaveLength(1);
    expect(existsSync(r.file(localDay(r.clock.t)))).toBe(false);
  });

  it('a file that cannot be written is tried again on the next pass (no line lost, none doubled)', () => {
    const r = rig();
    seed(r.db, r.root);
    r.clock.t = T0 + 30 * MIN;
    // A plain file where the folder should be: the write fails.
    writeFileSync(join(r.root, EVENT_FEED.dir), 'x');
    expect(r.feed.flush()).toBe(0);
    expect(r.logs.some((l) => l.includes('event feed write failed'))).toBe(true);
    rmSync(join(r.root, EVENT_FEED.dir));
    const n = r.feed.flush();
    expect(n).toBeGreaterThan(10);
    const ids = fileLines(r.file()).map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
  });
});

/** `scoped`: chat id -> the project it is held to (a project's Team Lead). */
function bridgeFor(r: ReturnType<typeof rig>, scoped: Record<string, string> = {}, identity?: ConstructorParameters<typeof CliBridge>[0]['identity']): CliBridge {
  const settings = new SettingsService({ db: r.db, log: () => undefined });
  return new CliBridge({
    db: r.db, now: () => r.clock.t, log: () => undefined, allowed: () => true, labs: () => ({ features: [] }), settings,
    projects: { list: () => [] }, sessions: { list: () => [] }, attention: { list: () => [] }, version: '0.0.0', command: () => 'x',
    events: r.feed,
    masterOf: (id) => (id in scoped ? 'project' : null),
    ...(identity ? { identity } : {}),
    rpc: (async (method: string) => {
      if (method === 'session.list') return (r.db.prepare('SELECT id, project_id AS projectId FROM sessions').all() as Array<{ id: string; projectId: string }>);
      throw new Error(`unexpected ${method}`);
    }) as unknown as ConstructorParameters<typeof CliBridge>[0]['rpc'],
  });
}
