import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { createRpcClient } from '@idx/protocol/rpc';
import { WebSocket } from 'ws';
import { openDatabase } from '../src/db/database.js';
import { MetricsService } from '../src/metrics/metrics-service.js';
import { startHost, type RunningHost } from '../src/start-host.js';
import { FakeDriver } from '../src/sessions/fake-driver.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

const DAY = 86_400_000;

describe('MetricsService', () => {
  it('counts per local day, keeps only safe names, prunes past retention', () => {
    let t = new Date(2026, 9, 13, 12).getTime();
    const m = new MetricsService(openDatabase(':memory:'), () => t);
    m.count('prompts.claude');
    m.count('prompts.claude');
    m.count('tools.Bash');
    m.count('tools.rm -rf /'); // not a name → other
    m.count('tokens.in.claude-opus', 1200);
    t += DAY;
    m.count('prompts.gemini');
    const week = m.week(7);
    expect(week.days).toHaveLength(7);
    expect(week.days.at(-2)?.values).toEqual({ 'prompts.claude': 2, 'tools.Bash': 1, 'tools.other': 1, 'tokens.in.claude-opus': 1200 });
    expect(week.days.at(-1)?.values).toEqual({ 'prompts.gemini': 1 });
    t += 100 * DAY;
    expect(m.prune(90)).toBe(5);
  });

  it('keeps timing stats (count, avg, max, latest) and survives a reopen (persistence)', () => {
    const dir = mkdtempSync(join(tmpdir(), 'idx-metrics-'));
    const file = join(dir, 'idx.db');
    const t = Date.now();
    const db = openDatabase(file);
    const m = new MetricsService(db, () => t);
    m.timing('firstToken', 900);
    m.timing('firstToken', 300);
    m.timing('chatSwitch', 40);
    db.close();
    const again = new MetricsService(openDatabase(file), () => t);
    expect(again.week().timings).toEqual({
      firstToken: { count: 2, avgMs: 600, maxMs: 900, lastMs: 300 },
      chatSwitch: { count: 1, avgMs: 40, maxMs: 40, lastMs: 40 },
    });
    rmSync(dir, { recursive: true, force: true });
  });
});

describe('session metrics (aggregate only, never content)', () => {
  let env: SessionEnv;
  afterEach(async () => { await env.sessions.stopAll(); env.cleanup(); });

  it('counts chats, prompts, first token, tools, tokens/cost by model, approvals, denials and failures', async () => {
    const counts: Array<[string, number]> = [];
    const timings: Array<[string, number]> = [];
    env = makeSessionEnv({ permissionPrefix: '!perm', metrics: { count: (k, n = 1) => { counts.push([k, n]); }, timing: (k, ms) => { timings.push([k, ms]); } } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', model: 'sonnet' });
    await env.sessions.send(s.id, { text: 'PRIVATE PROMPT TEXT' });
    const d: FakeDriver = env.lastDriver();
    env.tick(250);
    d.events.emit('delta', { messageId: 'm1', text: 'hi' } as never);
    d.events.emit('delta', { messageId: 'm1', text: 'again' } as never);
    const answer = { id: 'a1', sessionId: s.id, role: 'assistant' as const, ts: 2, parts: [
      { type: 'text' as const, text: 'SECRET ANSWER' },
      { type: 'tool_use' as const, id: 't1', name: 'Bash', input: { command: 'cat ~/.ssh/id_rsa' } },
      { type: 'usage' as const, inputTokens: 100, outputTokens: 20, durationMs: 5, costUsd: 0.01, totalCostUsd: 0.01, totalTokens: 120 },
    ] };
    d.events.emit('message', answer);
    d.events.emit('message', answer); // re-delivered: not counted twice
    await env.sessions.send(s.id, { text: '!perm ls' });
    d.events.emit('failure', { message: 'cli died' });
    const keys = counts.map(([k]) => k);
    expect(keys.filter((k) => k === 'chats.started.claude')).toHaveLength(1);
    expect(keys.filter((k) => k === 'prompts.claude')).toHaveLength(2);
    expect(keys.filter((k) => k === 'tools.Bash')).toHaveLength(1);
    expect(counts).toContainEqual(['tokens.in.sonnet', 100]);
    expect(counts).toContainEqual(['tokens.out.sonnet', 20]);
    expect(counts).toContainEqual(['cost.sonnet', 0.01]);
    expect(keys).toContain('turns.claude');
    expect(keys).toContain('errors.session');
    expect(timings).toEqual([['firstToken', 250]]);
    expect(JSON.stringify([counts, timings])).not.toMatch(/PRIVATE|SECRET|ssh|id_rsa|perm/);
  });

  it('counts approvals and denials as they resolve', async () => {
    const counts: string[] = [];
    env = makeSessionEnv({ permissionPrefix: '!perm', metrics: { count: (k) => { counts.push(k); }, timing: () => undefined } });
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude' });
    for (const decision of ['allow', 'deny'] as const) {
      await env.sessions.send(s.id, { text: '!perm true' });
      const p = env.sessions.messages(s.id).pendingPermissions.at(-1);
      if (!p) throw new Error('no permission');
      await env.sessions.answerPermission(s.id, p.id, decision);
    }
    expect(counts.filter((k) => k === 'approvals')).toHaveLength(1);
    expect(counts.filter((k) => k === 'denials')).toHaveLength(1);
  });
});

describe('host diagnostics RPC', () => {
  let host: RunningHost | undefined;
  let dir = '';
  afterEach(async () => { await host?.close(); rmSync(dir, { recursive: true, force: true }); });

  // Starts a host and two sandboxes. vitest's 5s default is that whole budget; a parallel host run timed out here
  // before the project-switch counts were checked. port is 0, so this is not a fixed port.
  it('answers diagnostics.info and metrics.week; counts project switches; records timings', async () => {
    dir = mkdtempSync(join(tmpdir(), 'idx-diag-'));
    host = await startHost({ dataDir: dir, port: 0, eagerResume: 0, insecureSecrets: true, drivers: { claude: (id) => new FakeDriver(id) } });
    const client = createRpcClient(new WebSocket(host.url));
    await client.ready;
    const info = await client.call('diagnostics.info', {});
    expect(info).toMatchObject({ pid: process.pid, sessions: { total: 0, live: 0, working: 0 }, terminals: 0, nodeVersion: process.versions.node });
    expect(info.sdk['claude-agent-sdk']).toMatch(/^\d+\.\d+\.\d+/);
    const win = await client.call('window.register', { bounds: { x: 0, y: 0, width: 800, height: 600 }, projectIds: [], activeProjectId: null, layout: {} } as never);
    const pa = await client.call('project.createSandbox', {});
    const pb = await client.call('project.createSandbox', {});
    await client.call('window.saveLayout', { id: win.id, projectIds: [pa.id, pb.id], activeProjectId: pa.id } as never);
    await client.call('window.saveLayout', { id: win.id, activeProjectId: pb.id } as never);
    await client.call('window.saveLayout', { id: win.id, activeProjectId: pb.id } as never); // same: not a switch
    await client.call('metrics.record', { timing: 'chatSwitch', ms: 42 });
    const week = await client.call('metrics.week', {});
    expect(week.days.at(-1)?.values.projectSwitches).toBe(2);
    expect(week.timings.chatSwitch).toMatchObject({ count: 1, lastMs: 42 });
    client.close();
  }, 30_000);
});

describe('MetricsService across a DST change (verifier round)', () => {
  it('lists each calendar day once on a fall-back day', () => {
    const tz = process.env.TZ;
    process.env.TZ = 'America/New_York';
    try {
      const t = new Date(2026, 10, 1, 23, 30).getTime();
      const m = new MetricsService(openDatabase(':memory:'), () => t);
      m.count('prompts.claude', 5);
      const days = m.week(7).days.map((d) => d.day);
      expect(new Set(days).size).toBe(7);
      expect(days.at(-1)).toBe('2026-11-01');
      expect(days[0]).toBe('2026-10-26');
    } finally { process.env.TZ = tz; }
  });
});
