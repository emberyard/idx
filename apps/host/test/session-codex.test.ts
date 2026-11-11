import { afterEach, describe, expect, it } from 'vitest';
import { CodexDriver } from '@idx/adapter-codex';
import type { HostSettings } from '@idx/protocol/schemas';
import { ApprovalService } from '../src/approvals/approval-service.js';
import type { SessionService } from '../src/sessions/session-service.js';
import { FakeAppServer, type Frame } from '../../../packages/adapter-codex/test/fake-app-server.js';
import { makeSessionEnv, type SessionEnv } from './session-env.js';

/**
 * IDX-1167: a Codex chat through the real SessionService, the real ApprovalService (its Bypass policy and held list), the real CodexDriver and the
 * fake app-server. A Codex request is a normal permission: Bypass answers what it may, and a held kind (publishing, force-push, a delete or a write
 * outside the project) becomes a card that waits for the person. Nothing reaches Codex as "accept" before that.
 */
let env: SessionEnv;
let server: FakeAppServer;
afterEach(async () => { await env?.sessions.stopAll?.().catch(() => undefined); env?.cleanup(); });
const until = async (what: string, f: () => boolean, ms = 5000) => { const t = Date.now(); while (!f()) { if (Date.now() - t > ms) throw new Error(`timed out: ${what}`); await new Promise((r) => setTimeout(r, 10)); } };
const answers = (): Array<Record<string, unknown>> => server.answers().map((f: Frame) => f.result as Record<string, unknown>);

function setup(held: HostSettings['approvalBypassHeld'] = ['publish', 'secret', 'spend', 'force-push', 'delete-outside', 'remote-delete', 'system', 'guardrail', 'write-outside', 'pipe-to-shell']) {
  const store: Partial<HostSettings> = { approvalBypassHeld: held };
  let sessions: SessionService | null = null;
  const approvals = new ApprovalService({
    now: () => Date.now(), log: () => {}, home: '/Users/nobody', file: null,
    settings: new (class { get(): HostSettings { return { sandboxCleanupDays: 14, ...store } as HostSettings; } set(p: Partial<HostSettings>): HostSettings { Object.assign(store, p); return this.get(); } })(),
    session: (id) => { const s = sessions?.get(id); return s ? { cwd: env.root, mode: s.permissionMode ?? 'ask', projectId: s.projectId } : undefined; },
    allow: async () => {},
  });
  server = new FakeAppServer();
  env = makeSessionEnv({ approvals, labs: { allows: () => true }, codex: (sessionId: string) => new CodexDriver(sessionId, { codexPath: () => '/fake/codex', spawn: server.spawn, baseEnv: {}, quietHintMs: 60_000, handshakeTimeoutMs: 3000, gate: () => ({ verified: true }) }) } as never);
  sessions = env.sessions;
}

describe('Codex chats in the host', () => {
  it('Ask first: a command and a file change are cards; the person\'s answers reach Codex as accept and decline', async () => {
    setup();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: 'codex', permissionMode: 'ask' });
    expect(s.kind).toBe('codex'); // a Codex account never runs Claude
    await until('idle', () => env.sessions.get(s.id).status === 'idle');
    expect(server.sent('thread/start')[0]!.params).toMatchObject({ sandbox: 'read-only', approvalsReviewer: 'user' });
    const file = server.fileItem('f1', [{ path: `${env.root}/a.ts`, kind: 'add', diff: 'x' }]);
    server.onTurn = async (id) => {
      server.turnStarted(id);
      server.itemStarted(id, server.commandItem('c1', 'pnpm test'));
      void server.commandApproval('c1', 'pnpm test');
      server.itemStarted(id, file);
      void server.fileApproval('f1');
    };
    await env.sessions.send(s.id, { text: 'go' });
    await until('cards', () => env.sessions.messages(s.id).pendingPermissions.length === 2);
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    expect(answers()).toEqual([]);
    const [a, b] = env.sessions.messages(s.id).pendingPermissions;
    expect([a!.tool, b!.tool].sort()).toEqual(['Bash', 'Write']);
    await env.sessions.answerPermission(s.id, a!.id, 'allow');
    await env.sessions.answerPermission(s.id, b!.id, 'deny');
    await until('answered', () => answers().length === 2);
    expect(answers().map((x) => x.decision).sort()).toEqual(['accept', 'decline']);
  });

  it('Bypass: a routine command is answered at once; publishing, a force-push, a delete outside the project and a write outside the project each become a card that waits', async () => {
    setup();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: 'codex', permissionMode: 'bypass' });
    await until('idle', () => env.sessions.get(s.id).status === 'idle');
    const outside = server.fileItem('f-out', [{ path: '/etc/hosts', kind: 'update', diff: '@@\n-a\n+b' }]);
    const push = ['git', 'push', '--force', 'origin', 'main'].join(' ');
    server.onTurn = async (id) => {
      server.turnStarted(id);
      for (const [i, cmd] of ['pnpm test', 'npm publish', push, 'rm -rf /Users/nobody/Documents'].entries()) {
        server.itemStarted(id, server.commandItem(`c${i}`, cmd));
        void server.commandApproval(`c${i}`, cmd);
      }
      server.itemStarted(id, outside);
      void server.fileApproval('f-out');
    };
    await env.sessions.send(s.id, { text: 'go' });
    await until('the routine command was answered', () => answers().length >= 1);
    await new Promise((r) => setTimeout(r, 100));
    expect(answers()).toEqual([{ decision: 'accept' }]); // only `pnpm test`
    const pending = env.sessions.messages(s.id).pendingPermissions;
    expect(pending).toHaveLength(4);
    expect(pending.every((p) => p.held !== undefined)).toBe(true);
    expect(pending.map((p) => p.held!.key.split(':')[0]).sort()).toEqual(['delete-outside', 'force-push', 'publish', 'write-outside']);
    expect(env.sessions.get(s.id).status).toBe('needs_you');
    // the person denies each one: Codex hears "decline", never "accept"
    for (const p of pending) await env.sessions.answerPermission(s.id, p.id, 'deny');
    await until('declined', () => answers().length === 5);
    expect(answers().filter((x) => x.decision === 'decline')).toHaveLength(4);
    expect(answers().filter((x) => x.decision === 'accept')).toHaveLength(1);
  });

  it('Plan only is `never` + read-only', async () => {
    setup();
    const s = await env.sessions.create({ projectId: env.projectId, kind: 'claude', profileId: 'codex', permissionMode: 'plan' });
    await until('idle', () => env.sessions.get(s.id).status === 'idle');
    expect(server.sent('thread/start')[0]!.params).toMatchObject({ approvalPolicy: 'never', sandbox: 'read-only' });
  });
});
