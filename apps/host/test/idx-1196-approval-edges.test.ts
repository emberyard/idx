import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { EMAIL } from '@idx/protocol/config-email';
import { REVIEW } from '@idx/protocol/config-review';
import type { HostSettings } from '@idx/protocol/schemas';
import { describe, expect, it } from 'vitest';
import { ApprovalService } from '../src/approvals/approval-service.js';
import { BypassNotifier, type NoticeEmail } from '../src/approvals/bypass-notifier.js';
import type { BypassRan } from '../src/approvals/approval-service.js';
import { EventMailer } from '../src/approvals/event-mailer.js';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { QuietFiles } from '../src/trust/quiet-files.js';

const PUBLISH = 'publish:npm publish';

/** Injected clock so a countdown can fire without fake timers or a real wait. */
function clock() {
  let now = 1_000_000;
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let ids = 0;
  return {
    now: () => now,
    tick: (ms: number) => { now += ms; },
    timers: {
      set: (fn: () => void, ms: number) => { const id = ++ids; timers.push({ at: now + ms, fn, id }); return id; },
      clear: (t: unknown) => { const i = timers.findIndex((x) => x.id === t); if (i >= 0) timers.splice(i, 1); },
    },
    advance: async (ms: number) => {
      now += ms;
      for (let t = timers.find((x) => x.at <= now); t; t = timers.find((x) => x.at <= now)) {
        timers.splice(timers.indexOf(t), 1);
        t.fn();
      }
      await Promise.resolve();
    },
  };
}

function approvals(opts: { mode?: string; timeout?: number; shipHeld?: boolean; file?: string | null } = {}) {
  const c = clock();
  const allowed: string[] = [];
  const store: Partial<HostSettings> = { approvalTimeoutSec: opts.timeout ?? 30, approvalBypassHeld: ['publish', 'system', 'secret'] };
  let mode = opts.mode ?? 'ask';
  const svc = new ApprovalService({
    now: c.now, log: () => {}, home: '/Users/me', file: opts.file === undefined ? null : opts.file,
    settings: {
      get: () => ({ sandboxCleanupDays: 14, ...store }) as HostSettings,
      set: (p) => { Object.assign(store, p); return { sandboxCleanupDays: 14, ...store } as HostSettings; },
    },
    session: () => ({ cwd: '/Users/me/proj', mode, projectId: 'pr1' }),
    allow: async (_s, id) => { allowed.push(id); },
    timers: c.timers,
    shipHeld: () => opts.shipHeld ?? false,
  });
  return { svc, allowed, store, clock: c, setMode: (m: string) => { mode = m; } };
}

describe('IDX-1196 approval edges', () => {
  it('an allow or always after a deny stays denied, and a second always does not add another key', () => {
    const { svc, store } = approvals({ mode: 'bypass', timeout: 0 });
    const publish = { command: 'npm publish' };
    expect(svc.bypassAllows('s1', { id: 'denied', tool: 'Bash', input: publish })).toBe(false);
    expect(svc.resolved('denied', 'deny')).toBeUndefined();
    expect(svc.resolved('denied', 'allow')).toBeUndefined();
    expect(svc.resolved('denied', 'always')).toBeUndefined();
    expect(svc.entries().find((e) => e.id === 'denied')).toMatchObject({ outcome: 'you-denied' });
    expect(svc.entries().find((e) => e.id === 'denied')?.always).toBeUndefined();

    expect(svc.bypassAllows('s1', { id: 'once', tool: 'Bash', input: publish })).toBe(false);
    svc.resolved('once', 'allow');
    svc.resolved('once', 'always');
    expect(svc.entries().find((e) => e.id === 'once')).toMatchObject({ outcome: 'you-allowed' });
    expect(svc.entries().find((e) => e.id === 'once')?.always).toBeUndefined();
    expect(store.approvalBypassAllowed).toBeUndefined();

    expect(svc.bypassAllows('s1', { id: 'stuck', tool: 'Bash', input: publish })).toBe(false);
    svc.resolved('stuck', 'always');
    svc.resolved('stuck', 'always');
    svc.resolved('stuck', 'deny');
    expect(svc.entries().find((e) => e.id === 'stuck')).toMatchObject({ outcome: 'you-allowed', always: true });
    expect(store.approvalBypassAllowed).toEqual({ pr1: [PUBLISH] });

    expect(svc.resolved('no-such-id', 'always')).toBeUndefined();
    expect(svc.resolved('no-such-id', 'allow')).toBeUndefined();
    expect(svc.revealCommand('s1', 'no-such-id', 'Bash', { command: 'sudo reboot' })).toBeUndefined();
    expect(svc.entries().some((e) => e.id === 'no-such-id')).toBe(false);
    expect(store.approvalBypassAllowed).toEqual({ pr1: [PUBLISH] });
  });

  it('a safe countdown does not allow a command that became riskier, or one already denied', async () => {
    const { svc, allowed, clock: c } = approvals({ timeout: 30, shipHeld: true });
    expect(svc.plan('s1', { id: 'push', tool: 'Bash', input: { command: 'pnpm test' } })).toEqual({ autoAllowAt: c.now() + 30_000 });
    svc.rejudge('s1', 'push', 'Bash', { command: "git -C '/tmp/文档' push origin feat/x" });
    expect(svc.entries().find((e) => e.id === 'push')).toMatchObject({
      outcome: 'held', level: 'serious', ruleId: 'ship.hold', shipHold: true, reason: REVIEW.shipHoldReason,
    });

    svc.plan('s1', { id: 'script', tool: 'Bash', input: { command: 'pnpm test' } });
    svc.rejudge('s1', 'script', 'Bash', { command: 'node build.js' });
    expect(svc.entries().find((e) => e.id === 'script')).toMatchObject({ outcome: 'asked', level: 'caution' });

    svc.plan('s1', { id: 'dup', tool: 'Bash', input: { command: 'pnpm test' } });
    svc.plan('s1', { id: 'dup', tool: 'Bash', input: { command: 'node build.js' } });

    svc.plan('s1', { id: 'den', tool: 'Bash', input: { command: 'pnpm test' } });
    svc.resolved('den', 'deny');

    svc.plan('s1', { id: 'exp', tool: 'Bash', input: { command: 'pnpm test' } });
    await c.advance(30_000);
    expect(allowed).toEqual(['exp']);
    svc.resolved('exp', 'deny');
    await c.advance(60_000);
    expect(allowed).toEqual(['exp']);
    expect(svc.entries().find((e) => e.id === 'den')?.outcome).toBe('you-denied');
    expect(svc.entries().find((e) => e.id === 'exp')?.outcome).toBe('allowed-timeout');
    expect(svc.entries().find((e) => e.id === 'push')?.outcome).toBe('held');
    expect(svc.entries().find((e) => e.id === 'script')?.outcome).toBe('asked');
    expect(svc.entries().find((e) => e.id === 'dup')).toMatchObject({ outcome: 'asked', level: 'caution' });
    expect(svc.resolved('expired-unknown', 'allow')).toBeUndefined();
    expect(svc.entries().some((e) => e.id === 'expired-unknown')).toBe(false);
  });

  it('a huge command and a unicode path stay serious for sudo, a ship push, and a credential write', () => {
    const huge = `${'a'.repeat(256 * 1024)}\nsudo reboot`;
    const { svc, allowed, clock: c, setMode } = approvals({ timeout: 30, shipHeld: true });
    expect(svc.plan('s1', { id: 'huge', tool: 'Bash', input: { command: huge } })).toEqual({});
    const row = svc.entries().find((e) => e.id === 'huge');
    expect(row).toMatchObject({ level: 'serious', ruleId: 'sudo', outcome: 'held' });
    expect(row!.summary.length).toBeLessThanOrEqual(160);
    expect(row!.summary).not.toContain('sudo');

    const buried = `echo ${'文'.repeat(20_000)}; git -C '/tmp/文档 项目' push origin feat/x`;
    expect(svc.plan('s1', { id: 'buried', tool: 'Bash', input: { command: buried } })).toEqual({});
    expect(svc.entries().find((e) => e.id === 'buried')).toMatchObject({
      level: 'serious', ruleId: 'ship.hold', outcome: 'held', shipHold: true, reason: REVIEW.shipHoldReason,
    });

    const cred = '/Users/me/proj/文档/../../.ssh/id_rsa';
    expect(svc.riskOf('s1', { tool: 'Edit', input: { file_path: cred } })).toMatchObject({ level: 'serious', ruleId: 'write.credential' });
    const nul = '/Users/me/proj/\u0000/../../.ssh/id_rsa';
    expect(svc.riskOf('s1', { tool: 'Edit', input: { file_path: nul } })).toMatchObject({ level: 'serious', ruleId: 'write.credential' });

    setMode('bypass');
    expect(svc.bypassAllows('s1', { id: 'huge-bypass', tool: 'Bash', input: { command: huge } })).toBe(false);
    expect(svc.entries().find((e) => e.id === 'huge-bypass')).toMatchObject({ outcome: 'held', bypassKey: 'system:sudo' });
    expect(svc.bypassAllows('s1', { id: 'push-bypass', tool: 'Bash', input: { command: buried } })).toBe(false);
    expect(svc.entries().find((e) => e.id === 'push-bypass')).toMatchObject({ outcome: 'held', ruleId: 'ship.hold', shipHold: true });
    return c.advance(60_000).then(() => { expect(allowed).toEqual([]); });
  });

  it('permission denied writing a trust file leaves the file unchanged and records no success', () => {
    const root = mkdtempSync(join(tmpdir(), 'idx-1196-trust-'));
    const home = join(root, 'home');
    const data = join(root, 'data');
    const project = join(home, '文档');
    const backups = join(data, 'files-changed', 'backups');
    mkdirSync(project, { recursive: true });
    mkdirSync(backups, { recursive: true });
    const file = join(home, '.claude.json');
    const original = '{"theme":"dark","numStartups":3}\n';
    writeFileSync(file, original, { mode: 0o644 });
    // Empty values, not {}: an unset key falls back to the real process environment and would edit the real Claude config.
    const rt = { home, env: { CLAUDE_CONFIG_DIR: '', GEMINI_CLI_HOME: '' } as Record<string, string | undefined> };
    const make = () => new QuietFiles({
      dataDir: data,
      projects: { get: () => ({ id: 'p1', name: '文档', path: project }), list: () => [{ id: 'p1', name: '文档', path: project }] },
      runtime: rt, now: () => 5_000, askFirst: () => true, log: () => {},
    });
    const idxEntries = (q: QuietFiles) => q.list().filter((e) => e.source === 'idx');
    try {
      chmodSync(backups, 0o555);
      try {
        const blocked = make();
        expect(blocked.decide('p1', 'claude', 'once')).toBe('error');
        expect(readFileSync(file, 'utf8')).toBe(original);
        expect(idxEntries(blocked)).toEqual([]);
        expect(existsSync(`${file}.idx-backup`)).toBe(false);
      } finally { chmodSync(backups, 0o755); }

      chmodSync(home, 0o555);
      const denied = make();
      try {
        expect(denied.decide('p1', 'claude', 'once')).toBe('error');
        expect(readFileSync(file, 'utf8')).toBe(original);
        expect(idxEntries(denied)).toEqual([]);
      } finally { chmodSync(home, 0o755); }

      expect(denied.decide('p1', 'claude', 'once')).toBe('trusted');
      const after = JSON.parse(readFileSync(file, 'utf8')) as { theme: string; numStartups: number; projects: Record<string, { hasTrustDialogAccepted?: boolean }> };
      expect(after.theme).toBe('dark');
      expect(after.numStartups).toBe(3);
      expect(after.projects[project]?.hasTrustDialogAccepted).toBe(true);
      expect(existsSync(`${file}.idx-backup`)).toBe(false);
      expect(idxEntries(denied)).toHaveLength(1);
    } finally {
      try { chmodSync(home, 0o755); } catch { /* already restored */ }
      try { chmodSync(backups, 0o755); } catch { /* already restored */ }
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('a duplicate bypass notice is sent once, and a torn mailer payload sends nothing', async () => {
    const N = BYPASS_HELD.notice;
    let now = 1_000_000;
    const timers: Array<{ at: number; fn: () => void; id: number }> = [];
    let ids = 0;
    const phone: Array<[string, string]> = [];
    const mails: NoticeEmail[] = [];
    const logs: string[] = [];
    const timerApi = {
      set: (fn: () => void, ms: number) => { const id = ++ids; timers.push({ at: now + ms, fn, id }); return id; },
      clear: (t: unknown) => { const i = timers.findIndex((x) => x.id === t); if (i >= 0) timers.splice(i, 1); },
    };
    const n = new BypassNotifier({
      now: () => now, log: (m) => logs.push(m), env: { RESEND_API_KEY: 're_test' },
      settings: { get: () => ({ bypassNoticeEmail: 'me@example.com' }) as HostSettings },
      describe: (sid) => ({ project: 'Proj', chat: `Chat ${sid}` }),
      phone: (sid, line) => { phone.push([sid, line]); return true; },
      openBase: async () => 'https://mac.tail.ts.net',
      transport: async (_key, mail) => { mails.push(mail); return 200; },
      timers: timerApi,
    });
    const ran = (id: string, command: string, category: BypassRan['notices'][number]['category']): BypassRan =>
      ({ id, ts: now, sessionId: 's1', tool: 'Bash', command, notices: [{ category, key: `${category}:${command}`, reason: 'why', ruleId: category }] });
    n.add(ran('same', 'npm publish', 'publish'));
    n.add(ran('same', 'npm publish', 'publish'));
    n.add(ran('same', 'sudo reboot', 'system'));
    const advance = async (ms: number) => {
      now += ms;
      for (let t = timers.find((x) => x.at <= now); t; t = timers.find((x) => x.at <= now)) { timers.splice(timers.indexOf(t), 1); t.fn(); }
      await n.idle();
    };
    await advance(N.batchMs);
    expect(n.entries()).toHaveLength(1);
    expect(n.entries()[0]).toMatchObject({ id: 'same', command: 'npm publish' });
    expect(phone).toHaveLength(1);
    expect(phone[0]![1]).toContain('Publish or deploy');
    expect(mails).toHaveLength(1);
    expect(mails[0]!.text).toContain('npm publish');
    expect(mails[0]!.text).not.toContain('reboot');
    n.add(ran('same', 'sudo reboot', 'system'));
    await advance(N.batchMs + N.emailGapMs);
    expect(mails).toHaveLength(1);
    expect(n.entries()).toHaveLength(1);

    const EV = EMAIL.events;
    const MIN = 60_000;
    const mailer = new EventMailer({
      now: () => now, log: (m) => logs.push(m), mail: n, atMac: () => false, attention: () => null, version: '0.1.75',
      settings: { get: () => ({ bypassNoticeEmail: 'me@example.com' }) as HostSettings },
      releaseSeen: { get: () => '', set: () => {} },
      accountOf: () => 'Claude Max',
      timers: timerApi,
    });
    const torn: unknown[] = [
      null, undefined, 'torn', {}, { sessionId: 's1' }, { sessionId: 's1', event: null }, { sessionId: 's1', event: 'done' },
      { event: { type: 'status', status: 'working' } }, { sessionId: '', event: { type: 'status', status: 'working' } },
      { sessionId: 's1', event: { type: 'message', message: null } },
      { sessionId: 's1', event: { type: 'message', message: { id: 'm', parts: null } } },
      { sessionId: 's1', event: { type: 'message', message: { id: 'm', parts: [null] } } },
    ];
    for (const payload of torn) expect(() => mailer.observe('session.event', payload)).not.toThrow();
    now += 5 * MIN;
    mailer.observe('session.event', { event: { type: 'status', status: 'done' } });
    mailer.observe('session.event', { sessionId: '', event: { type: 'status', status: 'done' } });
    mailer.observe('session.event', { sessionId: 'early', event: { type: 'status', status: 'done' } });
    mailer.observe('session.event', { sessionId: 'left', event: { type: 'status', status: 'working' } });
    mailer.observe('session.event', { sessionId: 'left', event: { type: 'status', status: 'idle' } });
    now += 5 * MIN;
    mailer.observe('session.event', { sessionId: 'left', event: { type: 'status', status: 'done' } });
    await advance(EV.batchMs);
    expect(mails).toHaveLength(1);

    mailer.observe('session.event', { sessionId: 's2', event: { type: 'status', status: 'working' } });
    now += 5 * MIN;
    // IDX-1883: "finished" comes from the host's owed notice; a torn or duplicate one adds nothing.
    for (const payload of [null, {}, { sessionId: '', tookMs: 5 * MIN }, { sessionId: 's2' }]) expect(() => mailer.observe('chat.finished', payload)).not.toThrow();
    mailer.observe('chat.finished', { sessionId: 's2', projectId: 'p', body: 'Done.', tookMs: 5 * MIN });
    mailer.observe('chat.finished', { sessionId: 's2', projectId: 'p', body: 'Done.', tookMs: 5 * MIN });
    await advance(EV.batchMs);
    expect(mails).toHaveLength(2);
    expect(mails[1]!.subject).toContain('Finished: Chat s2');
    expect(mails[1]!.headers?.['X-IDX-Email']).toBe('chat-finished');
    expect(logs.some((l) => l.includes('event email failed'))).toBe(false);
  });
});
