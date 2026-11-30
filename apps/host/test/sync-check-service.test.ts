import { describe, expect, it } from 'vitest';
import { DAY_MS, LABS } from '@idx/protocol/config';
import { JIRA_LINKS } from '@idx/protocol/config-jira';
import { SYNC_CHECK } from '@idx/protocol/config-sync-check';
import type { Project, SyncCheckResult } from '@idx/protocol/schemas';
import { openDatabase, type Db } from '../src/db/database.js';
import { LabsService } from '../src/labs/labs-service.js';
import { ChatRecapReader } from '../src/recap/chat-recap.js';
import { SyncCheckService } from '../src/sync/sync-check-service.js';

/** IDX-520: the four drift rules end to end over a fake git, a fake Jira and a real in-memory database. */

const NOW = 100 * DAY_MS;
const P1 = '11111111-1111-4111-8111-111111111111';
const P2 = '22222222-2222-4222-8222-222222222222';
const RS = '\u001e';
const FS = '\u001f';
const sha = (n: number): string => String(n).padStart(40, '0');
const rec = (n: number, subject: string, files: string[] = []): string => `${RS}${sha(n)}${FS}${Math.floor((NOW - n * 3_600_000) / 1000)}${FS}${subject}\n\n${files.join('\n')}\n`;
const project = (id: string, name: string, path: string): Project => ({ id, name, path, kind: 'repo', createdAt: 1, lastOpenedAt: 1, pinned: false, archived: false } as Project);
const text = (t: string): string => JSON.stringify([{ type: 'text', text: t }]);
let seq = 0;
const msg = (db: Db, sid: string, role: string, parts: string, ts: number): void => { db.prepare('INSERT INTO messages (id, session_id, role, parts, ts) VALUES (?, ?, ?, ?, ?)').run(`m${++seq}`, sid, role, parts, ts); };

interface Rig { svc: SyncCheckService; db: Db; labs: LabsService; gitCalls: string[][]; jiraCalls: string[]; now: { v: number } }

function rig(o: { logs?: Record<string, string | null>; remote?: string | null; jira?: 'none' | 'unconfigured' | Record<string, { status: string; done: boolean } | Error>; state?: 'on' | 'limited' | 'off'; limitedTo?: string[]; projects?: Project[]; hold?: (cwd: string, args: string[]) => Promise<void> } = {}): Rig {
  const db = openDatabase(':memory:');
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES (?, 'idx', '/a', 'repo', 1, 1), (?, 'site', '/b', 'repo', 1, 1)").run(P1, P2);
  const labs = new LabsService({ db, log: () => undefined, features: LABS.features });
  labs.set({ id: SYNC_CHECK.labId, state: o.state ?? 'on', ...(o.limitedTo ? { projects: o.limitedTo } : {}) });
  const gitCalls: string[][] = [];
  const jiraCalls: string[] = [];
  const now = { v: NOW };
  const logs = o.logs ?? { '/a': '', '/b': '' };
  const runGit = async (cwd: string, args: string[]): Promise<string | null> => {
    if (o.hold) await o.hold(cwd, args);
    gitCalls.push([cwd, ...args]);
    if (args[0] === 'remote') return o.remote === undefined ? 'git@github.com:emberyard/idx.git' : o.remote;
    if (args[0] !== 'log') throw new Error(`fake git: unexpected ${args.join(' ')}`);
    if (!args.includes('--first-parent') || !args.includes('--name-only')) throw new Error('fake git: wrong log shape');
    if (args[1] !== 'origin/main') return null; // only origin/main exists in this fake
    const v = logs[cwd];
    return v === undefined ? null : v;
  };
  const jira = o.jira === undefined || o.jira === 'none' ? undefined : {
    status: () => ({ configured: o.jira !== 'unconfigured' }),
    issueStatus: async (key: string) => {
      jiraCalls.push(key);
      const r = typeof o.jira === 'object' ? o.jira[key] : undefined;
      if (r instanceof Error) throw r;
      if (!r) throw new Error(JIRA_LINKS.copy.reasons.notFound);
      return { key, status: r.status, done: r.done, url: `https://team.example.net/browse/${key}` };
    },
  };
  const svc = new SyncCheckService({ db, now: () => now.v, log: () => undefined, labs, projects: { list: () => o.projects ?? [project(P1, 'idx', '/a'), project(P2, 'site', '/b')] }, recap: new ChatRecapReader(db), jira, runGit });
  return { svc, db, labs, gitCalls, jiraCalls, now };
}

const rule = (r: SyncCheckResult, id: string) => r.findings.filter((f) => f.rule === id);

describe('Sync check service (IDX-520)', () => {
  it('a stored Off still reads (the switch is gone)', async () => {
    const r = rig({ state: 'off', logs: { '/a': '', '/b': '' } });
    const res = await r.svc.check();
    expect(res.enabled).toBe(true);
    expect(r.gitCalls.length).toBeGreaterThan(0);
  });

  it('a stored Limited with no project still reads every project', async () => {
    const r = rig({ state: 'limited', logs: { '/a': '', '/b': '' } });
    const res = await r.svc.check();
    expect(res.enabled).toBe(true);
    expect(res.counts.projects).toBe(2);
  });

  it('commit-no-key and docs-missing from the default branch log, with the PR or commit to open', async () => {
    const r = rig({ logs: {
      '/a': rec(1, 'IDX-5: ok (#101)', ['apps/host/a.ts', 'docs/x.md'])
        + rec(2, 'fix the sidebar (#102)', ['apps/renderer/a.tsx', 'apps/renderer/a.test.tsx'])
        + rec(3, 'IDX-6: also fine, but no docs', ['apps/host/b.ts'])
        + rec(4, "Merge branch 'main' into feat/x", ['apps/host/c.ts']),
      '/b': '',
    } });
    const res = await r.svc.check();
    const noKey = rule(res, 'commit-no-key');
    expect(noKey).toHaveLength(1);
    expect(noKey[0]).toMatchObject({ title: 'fix the sidebar (#102)', projectName: 'idx', open: { kind: 'url', url: 'https://github.com/emberyard/idx/pull/102', label: SYNC_CHECK.copy.openPr } });
    const docs = rule(res, 'docs-missing');
    expect(docs.map((f) => f.title).sort()).toEqual(['IDX-6: also fine, but no docs', 'fix the sidebar (#102)']);
    expect(docs.find((f) => f.ticketKey === 'IDX-6')!.open).toMatchObject({ url: `https://github.com/emberyard/idx/commit/${sha(3)}`, label: SYNC_CHECK.copy.openCommit });
    expect(res.counts).toMatchObject({ projects: 2, commits: 4 });
  });

  it('falls back to the next branch candidate and never runs a git command that writes', async () => {
    const r = rig({ logs: { '/a': rec(1, 'IDX-1: x'), '/b': rec(1, 'IDX-1: x') } });
    await r.svc.check();
    const verbs = new Set(r.gitCalls.map((c) => c[1]));
    expect([...verbs].sort()).toEqual(['log', 'remote']);
    expect(r.gitCalls.every((c) => c[1] !== 'remote' || c.slice(2).join(' ') === 'get-url origin')).toBe(true);
  });

  it('a project with no readable history is counted in a note, not an error', async () => {
    const r = rig({ logs: { '/a': rec(1, 'IDX-1: x') } });
    const res = await r.svc.check();
    expect(res.notes.some((n) => n.code === 'skipped')).toBe(true);
    expect(res.counts.projects).toBe(1);
  });

  it('no GitHub remote: findings have nothing to open, not a wrong link', async () => {
    const r = rig({ remote: 'https://gitlab.com/a/b.git', logs: { '/a': rec(1, 'no key (#4)'), '/b': '' } });
    const res = await r.svc.check();
    expect(rule(res, 'commit-no-key')[0]!.open).toBeNull();
  });

  it('chat-no-pr: a quiet chat with a key and changed files and no PR link; not one with a PR, no files, working or too recent', async () => {
    const r = rig();
    const s = r.db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, created_at, updated_at, last_event_at, archived, labels) VALUES (?, ?, 'personal', 'claude', ?, ?, 1, 1, ?, ?, ?)");
    const lab = (k: string): string => JSON.stringify({ ticket: k });
    const old = NOW - 3 * 3_600_000;
    s.run('flag', P1, 'Sync the layers', 'idle', old, 0, lab('IDX-7'));
    s.run('haspr', P1, 'Other', 'idle', old, 0, lab('IDX-8'));
    s.run('nofiles', P1, 'Reading only', 'idle', old, 0, lab('IDX-9'));
    s.run('busy', P1, 'Busy', 'working', old, 0, lab('IDX-10'));
    s.run('fresh', P1, 'Fresh', 'idle', NOW - 60_000, 0, lab('IDX-11'));
    s.run('nokey', P1, 'no ticket here', 'idle', old, 0, null);
    // IDX-1530: a key only in a title, no stored label: never read, never flagged.
    s.run('titleonly', P1, 'IDX-14 only in the title', 'idle', old, 0, null);
    s.run('archived', P1, 'Gone', 'idle', old, 1, lab('IDX-12'));
    s.run('tagged', P1, 'untitled', 'idle', old, 0, null);
    r.db.prepare('INSERT INTO settings (key, value) VALUES (?, ?)').run(`${JIRA_LINKS.chatKeyPrefix}tagged`, JSON.stringify({ key: 'IDX-13', summary: null }));
    for (const id of ['flag', 'haspr', 'busy', 'fresh', 'nokey', 'titleonly', 'archived', 'tagged']) msg(r.db, id, 'system', JSON.stringify([{ type: 'files_changed', files: [{ path: 'a.ts', add: 1, del: 0 }] }]), old);
    msg(r.db, 'haspr', 'assistant', text('Opened https://github.com/emberyard/idx/pull/470'), old);
    const res = await r.svc.check();
    expect(rule(res, 'chat-no-pr').map((f) => f.id).sort()).toEqual(['chat-no-pr:flag', 'chat-no-pr:tagged']);
    const f = rule(res, 'chat-no-pr').find((x) => x.id === 'chat-no-pr:flag')!;
    expect(f).toMatchObject({ ticketKey: 'IDX-7', open: { kind: 'chat', projectId: P1, sessionId: 'flag' } });
    expect(f.detail).toBe(SYNC_CHECK.copy.detail.chatNoPr('IDX-7', 1));
  });

  it('merged-not-done: reads Jira only when connected, flags a key that is not Done, skips a look-alike, stops at the first auth failure', async () => {
    const logs = { '/a': rec(1, 'IDX-1: shipped') + rec(2, 'IDX-2: shipped') + rec(3, 'ZZZ-9: not a ticket'), '/b': '' };
    const ok = rig({ logs, jira: { 'IDX-1': { status: 'Done', done: true }, 'IDX-2': { status: 'In Review', done: false } } });
    const res = await ok.svc.check();
    expect(ok.jiraCalls.sort()).toEqual(['IDX-1', 'IDX-2', 'ZZZ-9']);
    const f = rule(res, 'merged-not-done');
    expect(f).toHaveLength(1);
    expect(f[0]).toMatchObject({ ticketKey: 'IDX-2', detail: SYNC_CHECK.copy.detail.notDone('IDX-2', 'In Review'), open: { kind: 'url', url: 'https://team.example.net/browse/IDX-2', label: SYNC_CHECK.copy.openTicket } });
    expect(res.notes.map((n) => n.code)).not.toContain('jira-failed');

    const bad = rig({ logs: { '/a': rec(1, 'IDX-1: a') + rec(2, 'IDX-2: b') + rec(3, 'IDX-3: c') + rec(4, 'IDX-4: d'), '/b': '' }, jira: { 'IDX-1': new Error(JIRA_LINKS.copy.reasons.auth), 'IDX-2': new Error(JIRA_LINKS.copy.reasons.auth), 'IDX-3': new Error(JIRA_LINKS.copy.reasons.auth), 'IDX-4': new Error(JIRA_LINKS.copy.reasons.auth) } });
    const res2 = await bad.svc.check();
    expect(bad.jiraCalls.length).toBeLessThanOrEqual(SYNC_CHECK.jiraConcurrency);
    expect(res2.notes.find((n) => n.code === 'jira-failed')!.text).toContain(JIRA_LINKS.copy.reasons.auth);
    expect(rule(res2, 'merged-not-done')).toEqual([]);
  });

  it('no Jira connector, or not configured: the rule does not run and a note says why', async () => {
    for (const jira of ['none', 'unconfigured'] as const) {
      const r = rig({ logs: { '/a': rec(1, 'IDX-1: shipped'), '/b': '' }, jira });
      const res = await r.svc.check();
      expect(r.jiraCalls).toEqual([]);
      expect(res.notes.map((n) => n.code)).toContain('jira-off');
    }
  });

  it('Limited checks only the chosen projects', async () => {
    const r = rig({ state: 'limited', limitedTo: [P2], logs: { '/a': rec(1, 'no key'), '/b': rec(2, 'IDX-2: fine') } });
    const res = await r.svc.check();
    expect(res.counts.projects).toBe(2);
    expect(res.findings.some((f) => f.rule === 'commit-no-key')).toBe(true);
  });

  it('caps findings per rule and counts the rest', async () => {
    const many = Array.from({ length: SYNC_CHECK.maxPerRule + 5 }, (_, i) => rec(i + 1, `no key ${i}`)).join('');
    const r = rig({ logs: { '/a': many, '/b': '' } });
    const res = await r.svc.check();
    expect(rule(res, 'commit-no-key')).toHaveLength(SYNC_CHECK.maxPerRule);
    expect(res.more).toBe(5);
  });

  it('keeps an answer for cacheMs, runs again on refresh after minRerunMs, and shares a run that is in flight', async () => {
    const r = rig({ logs: { '/a': rec(1, 'no key'), '/b': '' } });
    const [a, b] = await Promise.all([r.svc.check(), r.svc.check()]);
    expect(a).toBe(b);
    const calls = r.gitCalls.length;
    await r.svc.check();
    expect(r.gitCalls.length).toBe(calls); // cached
    r.now.v += SYNC_CHECK.minRerunMs - 1;
    await r.svc.check({ refresh: true });
    expect(r.gitCalls.length).toBe(calls); // too soon even when asked
    r.now.v += 2;
    await r.svc.check({ refresh: true });
    expect(r.gitCalls.length).toBeGreaterThan(calls);
  });

  it('finishing one project does not drop another project that is still running', async () => {
    const release: Record<string, () => void> = {};
    const waits = new Map<string, Promise<void>>();
    let hits = 0;
    const r = rig({
      logs: { '/a': '', '/b': '' },
      hold: (cwd) => {
        hits += 1;
        let p = waits.get(cwd);
        if (!p) { p = new Promise<void>((res) => { release[cwd] = res; }); waits.set(cwd, p); }
        return p;
      },
    });
    const a = r.svc.check({ projectId: P1 });
    const b = r.svc.check({ projectId: P2 });
    for (let i = 0; i < 50 && (release['/a'] === undefined || release['/b'] === undefined); i++) await new Promise((res) => setTimeout(res, 0));
    expect(release['/a']).toBeTypeOf('function');
    expect(release['/b']).toBeTypeOf('function');
    release['/a']!();
    await a;
    const held = hits;
    const again = r.svc.check({ projectId: P2 });
    for (let i = 0; i < 20; i++) await new Promise((res) => setTimeout(res, 0));
    expect(hits).toBe(held);
    release['/b']!();
    expect(await again).toBe(await b);
  });

  it('writes nothing to IDX\'s database either', async () => {
    const r = rig({ logs: { '/a': rec(1, 'no key'), '/b': '' } });
    const count = (): number => (r.db.prepare('SELECT (SELECT COUNT(*) FROM settings) + (SELECT COUNT(*) FROM messages) + (SELECT COUNT(*) FROM sessions) AS n').get() as { n: number }).n;
    const before = count();
    await r.svc.check();
    expect(count()).toBe(before);
  });
});
