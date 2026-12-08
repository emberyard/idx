import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { CodexDriver, offeredModes } from '@idx/adapter-codex';
import { CODEX_CLI, LABS, codexModeReason, codexPermissionModes, unavailableModes } from '@idx/protocol/config';
import { ProfileService } from '../src/profiles/profile-service.js';
import { CodexSafetyService, allowRuleCount, mcpServerNames } from '../src/codex/codex-safety.js';
import { probeClis } from '../src/connections/overview.js';
import { queryActivity } from '../src/usage/usage-activity.js';
import { UsageLedger } from '../src/usage/usage-ledger.js';
import { FakeAppServer } from '../../../packages/adapter-codex/test/fake-app-server.js';
import { makeTestEnv, unlockedSecrets, type TestEnv } from './helpers.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/** IDX-1167 safety follow-up. Every test uses a temp Codex home: the owner's ~/.codex is never read, and no real Codex runs. */
const dirs: string[] = [];
const home = (): string => { const d = mkdtempSync(join(tmpdir(), 'idx-codex-home-')); dirs.push(d); return d; };
let tenv: TestEnv | undefined;
let senv: SessionEnv | undefined;
afterEach(async () => { await senv?.sessions.stopAll?.().catch(() => undefined); senv?.cleanup(); tenv?.cleanup(); senv = undefined; tenv = undefined; for (const d of dirs.splice(0)) rmSync(d, { recursive: true, force: true }); });

function safety(opts: { codexHome: string; version?: string | undefined; enabled?: boolean }) {
  tenv = makeTestEnv();
  return new CodexSafetyService({ db: tenv.deps.db, codexHome: () => opts.codexHome, enabled: () => opts.enabled ?? true, version: () => ('version' in opts ? opts.version : '0.167.1'), now: () => 1_000 });
}
const addCodexChat = (db: TestEnv['deps']['db'], id: string, mode: string, writes: Array<[string, string | null]>) => {
  db.prepare("INSERT OR IGNORE INTO profiles (id, label, provider, env, kind, config) VALUES ('codex', 'Codex', 'codex', '{}', 'codex-default', '{}')").run();
  db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/p', 'repo', 1, 1) ON CONFLICT DO NOTHING").run();
  db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, permission_mode, created_at, updated_at, last_event_at) VALUES (?, 'p1', 'codex', 'codex', 't', 'idle', ?, 1, 1, 1)").run(id, mode);
  writes.forEach(([tool, resolved], i) => db.prepare('INSERT INTO permissions (id, session_id, tool, input, resolved_as, ts) VALUES (?, ?, ?, ?, ?, ?)').run(`${id}-${i}`, id, tool, '{}', resolved, 1));
};

describe('the Labs switch: Codex is off by default', () => {
  it('is registered, ships On since its real run (ticket 1383), and carries the one line of help', () => {
    const f = LABS.features.find((x) => x.id === CODEX_CLI.labId)!;
    expect(f.ships).toBe('on');
    expect(f.name).toBe('Codex as an agent');
    // Verified against the driver: sandbox read-only, approvals on request, the person is the reviewer (codex-config safeParams).
    expect(f.what).toBe('Chat with Codex in a project folder. You approve each file change and each command.');
  });

  it('entry point 1 and 2 (new chat CLI chip, Accounts & CLIs, phone start): the Codex account is marked off (unavailable to every picker) while Off, and available when on', () => {
    tenv = makeTestEnv();
    let on = false;
    const profiles = new ProfileService(tenv.deps, unlockedSecrets(tenv.deps), { codexOffered: () => on });
    // IDX-1447 / IDX-1387: the account stays in the list (its chats keep their name), marked off and unavailable; no surface offers it.
    expect(profiles.listPublic().filter((p) => p.provider === 'codex' && p.available !== false)).toEqual([]);
    expect(profiles.listPublic().find((p) => p.provider === 'codex')).toMatchObject({ off: true, available: false });
    on = true;
    expect(profiles.listPublic().find((p) => p.provider === 'codex')?.available).not.toBe(false);
    expect(profiles.listPublic().find((p) => p.provider === 'codex')?.off).not.toBe(true);
  });

  it('entry point 3 (a new chat, a phone start, a hand-off or a compare lane, all through session.create): refused before anything is recorded, with no Labs service and with the switch Off', async () => {
    for (const labs of [undefined, { allows: () => false }]) {
      senv = makeSessionEnv({ ...(labs ? { labs } : {}), codex: () => { throw new Error('a Codex driver must never be made while Codex is off'); } } as never);
      await expect(senv.sessions.create({ projectId: senv.projectId, kind: 'claude', profileId: 'codex', permissionMode: 'ask' })).rejects.toThrow(CODEX_CLI.gate.off);
      expect(senv.sessions.list().filter((s) => s.kind === 'codex')).toEqual([]);
      senv.cleanup();
    }
  });

  it('entry point 4 (Projects > Past chats: adopt, then resume): adopting a Codex chat is refused while Off; reading it (list, preview) stays as before', async () => {
    senv = makeSessionEnv({ labs: { allows: () => false } } as never);
    await expect(senv.sessions.adoptOutside({ projectId: senv.projectId, kind: 'codex', profileId: 'codex', providerSessionId: 'thread-1', title: 't', firstPrompt: 'p', createdAt: 1, lastModified: 2, messages: [], mark: undefined })).rejects.toThrow(CODEX_CLI.gate.off);
    expect(senv.sessions.list()).toEqual([]);
  });

  it('with the switch on, a chat starts (the gate lets Plan only and Ask first through)', async () => {
    const server = new FakeAppServer();
    senv = makeSessionEnv({ labs: { allows: (id: string) => id === CODEX_CLI.labId }, codex: (sessionId: string) => new CodexDriver(sessionId, { codexPath: () => '/fake/codex', spawn: server.spawn, baseEnv: {}, quietHintMs: 60_000, handshakeTimeoutMs: 3000 }) } as never);
    const s = await senv.sessions.create({ projectId: senv.projectId, kind: 'claude', profileId: 'codex', permissionMode: 'ask' });
    expect(s.kind).toBe('codex');
    expect(server.sent('thread/start')).toHaveLength(1);
  });

  it('entry point 5 (the Connections overview): the Codex row is skipped while Off', async () => {
    const seen: string[] = [];
    const rows = await probeClis(async (id) => { seen.push(id); return { found: false }; }, (async () => ({ code: 0, stdout: '', timedOut: false })) as never, new Set(['codex']));
    expect(rows.map((r) => r.id)).not.toContain('codex');
    expect(seen).not.toContain('codex');
  });
});

describe('write modes need a recorded live check', () => {
  it('baseline: Plan only and Ask first; Accept edits and Bypass are dimmed with the plain reason; Auto and Don\'t ask keep theirs', () => {
    expect(codexPermissionModes()).toEqual(['ask', 'plan']);
    const dim = Object.fromEntries(unavailableModes('codex', codexPermissionModes()).map((u) => [u.id, u.reason]));
    expect(dim['accept-edits']).toBe('Not verified against your Codex version yet');
    expect(dim['bypass']).toBe('Not verified against your Codex version yet');
    expect(dim['auto']).toBe('Codex has no reviewed auto mode in IDX yet.');
    expect(dim['dont-ask']).toBe('Codex has no deny-by-default mode.');
  });

  it('the Mode menu dims what the gate refuses, with the refusal marker deciding the reason', () => {
    const offered = codexPermissionModes(['plan', 'blocked:rules']);
    expect(offered).toEqual(['plan']);
    expect(codexModeReason('ask', ['plan', 'blocked:rules'])).toBe(CODEX_CLI.gate.rules);
    expect(codexModeReason('bypass', ['plan', 'blocked:mcp'])).toBe(CODEX_CLI.gate.mcp);
    expect(codexPermissionModes(['ask', 'accept-edits', 'plan', 'bypass'])).toEqual(['ask', 'accept-edits', 'plan', 'bypass']);
  });

  it('not verified by default; only a record for exactly the installed build counts', () => {
    const svc = safety({ codexHome: home() });
    expect(svc.isVerified()).toBe(false);
    expect(svc.gate()).toEqual({ verified: false });
    expect(svc.state().modes).toEqual(['ask', 'plan']);
  });

  it('records nothing and says why: unknown version, a build below the minimum, a chat that is not Codex, not in Ask first, or with no approved write', () => {
    let svc = safety({ codexHome: home(), version: undefined });
    addCodexChat(tenv!.deps.db, 'c1', 'ask', [['Write', 'allow']]);
    expect(svc.recordVerified('c1').problems?.join(' ')).toContain('version is not known');
    svc = new CodexSafetyService({ db: tenv!.deps.db, codexHome: () => home(), enabled: () => true, version: () => '0.100.0' });
    expect(svc.recordVerified('c1').problems?.join(' ')).toContain('Update Codex');
    svc = new CodexSafetyService({ db: tenv!.deps.db, codexHome: () => home(), enabled: () => true, version: () => '0.167.1' });
    expect(svc.recordVerified('missing').problems).toContain('That chat does not exist.');
    addCodexChat(tenv!.deps.db, 'c2', 'accept-edits', [['Write', 'allow']]);
    expect(svc.recordVerified('c2').problems).toContain('The check needs a Codex chat in Ask first.');
    addCodexChat(tenv!.deps.db, 'c3', 'ask', [['Bash', 'deny'], ['Write', 'deny'], ['Edit', null]]);
    expect(svc.recordVerified('c3').problems?.join(' ')).toContain('No change in that chat');
    expect(svc.isVerified()).toBe(false);
    expect(tenv!.deps.db.prepare("SELECT COUNT(*) AS n FROM settings WHERE key = 'codexVerified'").get()).toEqual({ n: 0 });
  });

  it('ticket 1383: a command approval alone counts (codex 0.171.0 writes through commands)', () => {
    const svc = safety({ codexHome: home() });
    addCodexChat(tenv!.deps.db, 'cmd', 'ask', [['Bash', 'allow']]);
    const r = svc.recordVerified('cmd');
    expect(r.problems).toBeUndefined();
    expect(r.verified).toBe(true);
  });

  it('records the live check when an Ask first Codex chat had a write come to IDX and the person allowed it; the gate then offers Accept edits and Bypass for that build only', () => {
    const svc = safety({ codexHome: home() });
    addCodexChat(tenv!.deps.db, 'c1', 'ask', [['Write', 'allow']]);
    const r = svc.recordVerified('c1');
    expect(r.problems).toBeUndefined();
    expect(r.verified).toBe(true);
    expect(r.modes).toEqual(['ask', 'accept-edits', 'plan', 'bypass']);
    expect(JSON.parse((tenv!.deps.db.prepare("SELECT value FROM settings WHERE key = 'codexVerified'").get() as { value: string }).value)).toEqual({ version: '0.167.1', at: 1_000, sessionId: 'c1', approvals: 1 });
    // another build is not verified
    const updated = new CodexSafetyService({ db: tenv!.deps.db, codexHome: () => home(), enabled: () => true, version: () => '0.170.0' });
    expect(updated.isVerified()).toBe(false);
  });
});

describe('allow rules and MCP tools in the owner\'s own Codex setup refuse every writing mode', () => {
  it('reads allow rules (allow is the default decision; prompt and forbidden are safe; comments are ignored) without opening anything else', () => {
    expect(allowRuleCount('prefix_rule(pattern=["git","status"], decision="allow")')).toBe(1);
    expect(allowRuleCount('prefix_rule(pattern=["ls"])')).toBe(1);
    expect(allowRuleCount('prefix_rule(pattern=["rm"], decision="forbidden")\nprefix_rule(pattern=["curl"], decision = "prompt")')).toBe(0);
    expect(allowRuleCount('# prefix_rule(pattern=["ls"], decision="allow")')).toBe(0);
  });

  it('reads MCP server names, not values, and skips a server that is switched off', () => {
    const toml = ['model = "x"', '[mcp_servers.github]', 'command = "npx"', 'env = { TOKEN = "secret" }', '[mcp_servers.github.env]', 'TOKEN = "secret"', '[mcp_servers.old]', 'enabled = false', '[other]', 'enabled = true'].join('\n');
    expect(mcpServerNames(toml)).toEqual(['github']);
  });

  it('allow rules: the gate is blocked with the reason and a count, writing modes are refused by the driver, Plan only still runs', async () => {
    const h = home();
    mkdirSync(join(h, 'rules'));
    writeFileSync(join(h, 'rules', 'default.rules'), 'prefix_rule(pattern=["git","status"], decision="allow")\nprefix_rule(pattern=["ls"])\n');
    const svc = safety({ codexHome: h });
    addCodexChat(tenv!.deps.db, 'c1', 'ask', [['Write', 'allow']]);
    const gate = svc.gate();
    expect(gate.blocked).toEqual([{ kind: 'rules', reason: CODEX_CLI.gate.rules }]);
    expect(svc.state().blocked[0]!.detail).toBe('2 allow rules in default.rules');
    expect(offeredModes({ ...gate, verified: true })).toEqual(['plan', 'blocked:rules']);
    const r = svc.recordVerified('c1');
    expect(r.verified).toBe(false);
    expect(r.problems?.join(' ')).toContain('allow rules');
    const server = new FakeAppServer();
    const d = new CodexDriver('s1', { codexPath: () => '/fake/codex', spawn: server.spawn, baseEnv: {}, handshakeTimeoutMs: 3000, gate: () => svc.gate() });
    for (const mode of ['ask', 'accept-edits', 'bypass'] as const) await expect(d.start({ cwd: '/p', mode, profileEnv: {} })).rejects.toThrow(CODEX_CLI.gate.rules);
    expect(server.received).toEqual([]);
    await d.start({ cwd: '/p', mode: 'plan', profileEnv: {} });
    await d.stop();
  });

  it('MCP tools: the gate is blocked with its own reason; writing modes are refused', async () => {
    const h = home();
    writeFileSync(join(h, 'config.toml'), '[mcp_servers.fs]\ncommand = "mcp-fs"\n');
    const svc = safety({ codexHome: h });
    expect(svc.gate().blocked).toEqual([{ kind: 'mcp', reason: CODEX_CLI.gate.mcp }]);
    expect(svc.state().blocked[0]!.detail).toBe('1 MCP server: fs');
    const server = new FakeAppServer();
    const d = new CodexDriver('s1', { codexPath: () => '/fake/codex', spawn: server.spawn, baseEnv: {}, handshakeTimeoutMs: 3000, gate: () => ({ ...svc.gate(), verified: true }) });
    await expect(d.start({ cwd: '/p', mode: 'ask', profileEnv: {} })).rejects.toThrow(CODEX_CLI.gate.mcp);
    expect(server.received).toEqual([]);
  });

  it('a clean Codex home is not blocked; a missing one is not blocked; auth.json is never opened', () => {
    const h = home();
    writeFileSync(join(h, 'auth.json'), '{"token":"SECRET"}');
    expect(safety({ codexHome: h }).gate().blocked).toBeUndefined();
    expect(safety({ codexHome: join(h, 'nope') }).gate().blocked).toBeUndefined();
  });
});

describe('unknown cost is never zero', () => {
  it('a Codex turn with no cost is stored as NULL and the Activity total says it excludes it (turns without a cost), never $0', () => {
    tenv = makeTestEnv();
    const db = tenv.deps.db;
    db.prepare("INSERT OR IGNORE INTO profiles (id, label, provider, env, kind, config) VALUES ('codex', 'Codex', 'codex', '{}', 'codex-default', '{}')").run();
    db.prepare("INSERT INTO projects (id, name, path, kind, created_at, last_opened_at) VALUES ('p1', 'p', '/p', 'repo', 1, 1)").run();
    db.prepare("INSERT INTO sessions (id, project_id, profile_id, kind, title, status, permission_mode, created_at, updated_at, last_event_at) VALUES ('c1', 'p1', 'codex', 'codex', 't', 'idle', 'ask', 1, 1, 1)").run();
    const ledger = new UsageLedger({ db, settings: { get: () => ({}) } as never, now: () => 5_000, log: () => {} } as never);
    const session = { id: 'c1', projectId: 'p1', profileId: 'codex', kind: 'codex', title: 't' } as never;
    ledger.recordTurn(session, 'm1', { type: 'usage', inputTokens: 100, outputTokens: 50, durationMs: 10, costUsd: null, totalCostUsd: null, totalTokens: 150 }, 5_000);
    const row = db.prepare("SELECT cost_usd AS c, cost_source AS s FROM usage_events WHERE id = 'turn:m1'").get() as { c: number | null; s: string };
    expect(row).toEqual({ c: null, s: 'none' });
    const res = queryActivity(db, { sinceMs: 0, groupBy: 'cli' } as never, 10_000);
    expect(res.totals.costCliUsd).toBeNull();
    expect(res.totals.unpricedTurns).toBe(1);
    expect(res.rows[0]).toMatchObject({ key: 'codex', costCliUsd: null, unpricedTurns: 1 });
  });
});
