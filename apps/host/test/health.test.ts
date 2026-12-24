import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { HEALTH, idxPathsFromRoot } from '@idx/protocol/config';
import { ErrorStore } from '@idx/protocol/log-file';
import { openDatabase } from '../src/db/database.js';
import { chatTimeline } from '../src/health/chat-timeline.js';
import { HealthService } from '../src/health/health-service.js';
import { hostObservability } from '../src/observability.js';

/** Ticket 521: the Health summary over real log files, the repeat notice, and one chat's timeline from stored rows. */

const dirs: string[] = [];
afterEach(() => { for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });
const tmp = (): string => { const d = mkdtempSync(join(tmpdir(), 'idx-health-')); dirs.push(d); return d; };

describe('Health summary and notice', () => {
  it('writes 700 identical EMFILE warnings as a handful of lines and the panel still counts all of them', () => {
    const root = tmp();
    const paths = idxPathsFromRoot(root);
    mkdirSync(paths.logs, { recursive: true });
    const obs = hostObservability(paths, '0.0.0-test');
    const notices: unknown[] = [];
    const allowed = { on: true };
    const svc = new HealthService({ paths, errors: obs.errors, now: Date.now, allowed: () => allowed.on, broadcast: (n) => notices.push(n) });
    obs.onRepeat((n) => svc.notice(n));
    for (let i = 0; i < 687; i++) obs.log('files: watch failed', new Error(`EMFILE: too many open files, watch /p${i}`));
    obs.log.debug?.('chat budget: x'); obs.log.debug?.('chat budget: x');
    obs.flush();
    const file = join(paths.logs, 'host.jsonl');
    const lineCount = readFileSync(file, 'utf8').trim().split('\n').length;
    expect(lineCount).toBeLessThan(10);
    const s = svc.summary('hour');
    expect(s.groups).toHaveLength(1);
    expect(s.groups[0]).toMatchObject({ level: 'warn', count: 687 });
    expect(s.groups[0]!.explanation).toMatch(/Too many files are open/);
    expect(notices).toHaveLength(1);
    expect(notices[0]).toMatchObject({ level: 'warn', count: HEALTH.notice.afterRepeats });
    // The Labs switch is read when a notice would fire: Off sends nothing.
    allowed.on = false;
    svc.notice({ level: 'warn', key: 'k', message: 'm', count: 99, firstTs: 0, lastTs: 0 });
    expect(notices).toHaveLength(1);
  });

  it('reads rotated files and error records, and an empty folder gives no groups', () => {
    const root = tmp();
    const paths = idxPathsFromRoot(root);
    mkdirSync(paths.logs, { recursive: true });
    const errors = new ErrorStore(join(root, 'diagnostics', 'errors.jsonl'), { version: 't' });
    const svc = new HealthService({ paths, errors, now: Date.now, allowed: () => true, broadcast: () => undefined });
    expect(svc.summary('day').groups).toEqual([]);
    writeFileSync(join(paths.logs, 'host.jsonl.1'), `${JSON.stringify({ ts: new Date().toISOString(), level: 'error', component: 'host', msg: 'in rotated file' })}\n`);
    errors.add({ component: 'host', kind: 'rpc', message: 'rpc broke' });
    const g = svc.summary('hour').groups.map((x) => x.message).sort();
    expect(g).toEqual(['host: rpc broke', 'in rotated file']);
  });
});

describe('chatTimeline', () => {
  it('lists start, turns, tool failures, approvals and waits in order, with names and times only', () => {
    const db = openDatabase(':memory:');
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('11111111-1111-4111-8111-111111111111', 'p', '/a', 'repo', 1, 1)").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at) VALUES ('s', '11111111-1111-4111-8111-111111111111', 'personal', 'claude', 't', 'idle', 1000, 1, 1)").run();
    const msg = (id: string, role: string, parts: unknown[], ts: number): void => { db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(id, 's', role, JSON.stringify(parts), ts); };
    msg('m1', 'user', [{ type: 'text', text: 'SECRET PROMPT' }], 2000);
    msg('m2', 'assistant', [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'SECRET COMMAND' } }], 3000);
    msg('m3', 'user', [{ type: 'tool_result', id: 't1', output: 'SECRET OUT', isError: true }], 4000);
    msg('m4', 'system', [{ type: 'worked', durationMs: 5000, toolCount: 1 }], 7000);
    db.prepare("INSERT INTO permissions (id, session_id, tool, input, resolved_as, ts) VALUES ('p1', 's', 'Edit', '{\"path\":\"/secret\"}', 'allow', 3500)").run();
    db.prepare("INSERT INTO time_spans (id, kind, start_ts, end_ts, day, session_id) VALUES ('w1', 'wait', 3500, 6000, '2026-10-31', 's'), ('w2', 'wait', 100, 200, '2026-10-31', 's')").run();
    const t = chatTimeline(db, 's');
    expect(t.events.map((e) => e.kind)).toEqual(['start', 'turn', 'approval', 'wait', 'tool_failure', 'turn_end']);
    expect(t.events.find((e) => e.kind === 'tool_failure')).toMatchObject({ subject: 'Bash' });
    expect(t.events.find((e) => e.kind === 'approval')).toMatchObject({ subject: 'Edit', outcome: 'allow' });
    expect(t.events.find((e) => e.kind === 'wait')).toMatchObject({ durationMs: 2500 });
    expect(t.events.find((e) => e.kind === 'turn_end')).toMatchObject({ durationMs: 5000 });
    expect(JSON.stringify(t)).not.toMatch(/SECRET|secret/);
    expect(chatTimeline(db, 'nope')).toMatchObject({ events: [], truncated: false });
  });
});
