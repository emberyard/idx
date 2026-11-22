import { describe, expect, it } from 'vitest';
import { EMAIL } from '@idx/protocol/config-email';
import type { HostSettings } from '@idx/protocol/schemas';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import { BypassNotifier, type NoticeEmail } from '../src/approvals/bypass-notifier.js';
import type { BypassRan } from '../src/approvals/approval-service.js';

const N = BYPASS_HELD.notice;
/** A force-push to main, as the agent would type it. */
const FORCE = ['git', 'push', '--force', 'origin', 'main'].join(' ');

/** IDX-916 / IDX-933: what Bypass ran reaches the person batched (phone) and by how loud it is (email). No real email is sent. */
function setup(over: Partial<HostSettings> = {}, env: Record<string, string> = { RESEND_API_KEY: 're_test' }, context: { status?: string; cli?: string; said?: string } | null = null) {
  let now = 1_000_000;
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let ids = 0;
  const settings: Partial<HostSettings> = { bypassNoticeEmail: 'me@example.com', ...over };
  const phone: Array<[string, string]> = [];
  const mails: Array<{ key: string; mail: NoticeEmail }> = [];
  const n = new BypassNotifier({
    now: () => now, log: () => {}, env,
    settings: { get: () => settings as HostSettings },
    describe: (sid) => ({ project: 'Proj', chat: `Chat ${sid}` }),
    context: () => context,
    phone: (sid, line) => { phone.push([sid, line]); return true; },
    openBase: async () => 'https://mac.tail.ts.net',
    transport: async (key, mail) => { mails.push({ key, mail }); return 200; },
    readFile: (p) => (p === '/keys.env' ? 'OTHER=1\nRESEND_API_KEY="re_from_file"\n' : (() => { throw new Error('no'); })()),
    timers: { set: (fn, ms) => { const id = ++ids; timers.push({ at: now + ms, fn, id }); return id; }, clear: (t) => { const i = timers.findIndex((x) => x.id === t); if (i >= 0) timers.splice(i, 1); } },
  });
  const advance = async (ms: number) => {
    now += ms;
    for (let t = timers.find((x) => x.at <= now); t; t = timers.find((x) => x.at <= now)) { timers.splice(timers.indexOf(t), 1); t.fn(); }
    await n.idle();
  };
  const ran = (id: string, sessionId: string, command: string, category: BypassRan['notices'][number]['category'], reason = 'why'): BypassRan =>
    ({ id, ts: now, sessionId, tool: 'Bash', command, notices: [{ category, key: `${category}:${command}`, reason, ruleId: category }] });
  return { n, phone, mails, advance, ran, settings };
}

describe('IDX-916 / IDX-933 Bypass notifier', () => {
  it('batches: one phone alert per chat (kinds only); urgent kinds get their own alert email at once, the rest the Activity email', async () => {
    const { n, phone, mails, advance, ran } = setup();
    n.add(ran('a', 's1', 'npm publish', 'publish', 'npm publish: publishes a package'));
    n.add(ran('b', 's1', 'sudo launchctl load -w /Library/LaunchDaemons/x.plist', 'system'));
    n.add(ran('c', 's2', 'rm -rf ~/x', 'delete-outside'));
    expect(phone).toEqual([]);
    await advance(N.batchMs);
    expect(phone).toEqual([['s1', 'Ran in Run without asking: Publish or deploy, Admin rights and system settings'], ['s2', 'Ran in Run without asking: Delete outside the project']]);
    expect(mails).toHaveLength(2);
    const [alert, activity] = [mails[0]!.mail, mails[1]!.mail];
    expect(mails[0]!.key).toBe('re_test');
    expect(alert).toMatchObject({ to: ['me@example.com'], from: 'IDX Alerts <onboarding@resend.dev>', subject: '2 risky actions ran in Proj', headers: { 'X-IDX-Email': 'alert', 'X-IDX-Tier': 'urgent' } });
    for (const s of ['npm publish', 'rm -rf ~/x', 'Chat s1', 'Chat s2', 'Cannot be undone', 'https://mac.tail.ts.net/#/c/s1']) expect(alert.text).toContain(s);
    expect(activity).toMatchObject({ from: 'IDX Activity <onboarding@resend.dev>', subject: 'Run without asking ran 1 risky command in Proj' });
    expect(activity.text).toContain('launchctl unload /Library/LaunchDaemons/x.plist');
    expect(n.entries().map((e) => [e.id, e.told])).toEqual([['c', ['phone', 'email']], ['b', ['phone', 'email']], ['a', ['phone', 'email']]]);
  });

  it('finding 21: secret-looking strings in the command, the reasons and the agent words are hidden before the email leaves', async () => {
    // Built at run time so no scanner mistakes the fixture for a real key.
    const npm = ['npm', 'A'.repeat(8), 'b'.repeat(8), 'C'.repeat(8)].join('_');
    const ant = ['sk', 'ant', 'api03', 'Z'.repeat(24)].join('-');
    const { n, mails, advance, ran } = setup({}, { RESEND_API_KEY: 're_test' }, { said: `I used ${ant} to publish` });
    n.add(ran('a', 's1', `NPM_TOKEN=${npm} npm publish --otp 123456`, 'publish', `publish with ${ant}`));
    await advance(N.batchMs);
    expect(mails).toHaveLength(1);
    const { text, html } = mails[0]!.mail;
    for (const body of [text, html]) {
      expect(body).not.toContain(npm);
      expect(body).not.toContain(ant);
      expect(body).toContain('npm publish');
    }
    // The local Diagnostics list is not sent anywhere and keeps what ran.
    expect(n.entries()[0]!.command).toContain(npm);
  });

  it('Activity: at most one email per gap; urgent alerts never wait for the gap', async () => {
    const { n, phone, mails, advance, ran } = setup();
    n.add(ran('a', 's1', 'git config --global core.editor vim', 'guardrail'));
    await advance(N.batchMs);
    n.add(ran('b', 's1', 'sudo defaults write com.apple.dock autohide -bool true', 'system'));
    await advance(N.batchMs);
    n.add(ran('c', 's1', FORCE, 'force-push'));
    await advance(N.batchMs);
    expect(phone).toHaveLength(3);
    expect(mails.map((m) => m.mail.headers?.['X-IDX-Email'])).toEqual(['activity', 'alert']);
    expect(mails[1]!.mail.subject).toBe('Force-pushed to main in Proj');
    await advance(N.emailGapMs);
    expect(mails).toHaveLength(3);
    expect(mails[2]!.mail.text).toContain('defaults delete com.apple.dock autohide');
  });

  it('the email quotes the agent: its reason, its last words (unless switched off) and what the chat is doing now', async () => {
    const a = setup({}, { RESEND_API_KEY: 're_test' }, { status: 'working', cli: 'Claude Code', said: 'Dropping the .env commit now.' });
    a.n.add({ ...a.ran('a', 's1', FORCE, 'force-push'), why: 'Remove the leaked .env from main' });
    await a.advance(N.batchMs);
    expect(a.mails[0]!.mail.text).toContain('Its reason: “Remove the leaked .env from main”');
    expect(a.mails[0]!.mail.text).toContain('Dropping the .env commit now.');
    expect(a.mails[0]!.mail.text).toContain('Claude Code is still working');
    const b = setup({ emailIncludeSaid: false }, { RESEND_API_KEY: 're_test' }, { status: 'done', said: 'secret plan' });
    b.n.add(b.ran('a', 's1', FORCE, 'force-push'));
    await b.advance(N.batchMs);
    expect(b.mails[0]!.mail.text).not.toContain('secret plan');
  });

  it('senders by purpose on the person’s domain, their override, and the old single sender as the domain', () => {
    const a = setup({ emailDomain: 'example.org', emailSenders: { activity: 'Quiet <quiet@example.org>' } });
    expect(a.n.sender('alerts')).toBe('IDX Alerts <alerts@example.org>');
    expect(a.n.sender('activity')).toBe('Quiet <quiet@example.org>');
    expect(setup({ bypassNoticeEmailFrom: 'IDX <idx@example.net>' }).n.sender('alerts')).toBe('IDX Alerts <alerts@example.net>');
  });

  it('no address = no email; no key = no email (logged), the key file wins over the environment, untrusted text is escaped', async () => {
    const a = setup({ bypassNoticeEmail: '' });
    a.n.add(a.ran('a', 's1', 'npm publish', 'publish'));
    await a.advance(N.batchMs + N.emailGapMs);
    expect(a.mails).toEqual([]);
    expect(a.phone).toHaveLength(1);
    const b = setup({}, {});
    b.n.add(b.ran('a', 's1', 'npm publish', 'publish'));
    await b.advance(N.batchMs);
    expect(b.mails).toEqual([]);
    const c = setup({ bypassNoticeKeyFile: '/keys.env' });
    c.n.add(c.ran('a', 's1', 'echo "<script>alert(1)</script>" && npm publish', 'publish'));
    await c.advance(N.batchMs);
    expect(c.mails[0]!.key).toBe('re_from_file');
    expect(c.mails[0]!.mail.html).not.toContain('<script>');
    expect(c.mails[0]!.mail.html).toContain('&lt;script&gt;');
  });

  it('a long batch stays under Gmail’s clipping size and counts what it does not list', async () => {
    const { n, mails, advance, ran } = setup();
    for (let i = 0; i < 60; i++) n.add(ran(`r${i}`, 's1', `sudo tee /etc/job${i}.conf <<< "${'x'.repeat(3_000)}"`, 'write-outside'));
    await advance(N.batchMs);
    const m = mails[0]!.mail;
    expect(new TextEncoder().encode(m.html).length).toBeLessThanOrEqual(EMAIL.maxHtmlBytes);
    expect(m.text).toContain('And 20 more commands');
  });
});
