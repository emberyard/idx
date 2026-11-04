import { describe, expect, it } from 'vitest';
import { BYPASS_HELD } from '@idx/protocol/config-bypass';
import type { HostSettings } from '@idx/protocol/schemas';
import { BypassNotifier, type NoticeEmail } from '../src/approvals/bypass-notifier.js';
import type { BypassRan } from '../src/approvals/approval-service.js';

const N = BYPASS_HELD.notice;

/** IDX-916: what Bypass ran reaches the person batched: one phone alert per chat per batch, at most one email per gap. No real email is sent. */
function setup(over: Partial<HostSettings> = {}, env: Record<string, string> = { RESEND_API_KEY: 're_test' }) {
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

describe('IDX-916 Bypass notifier', () => {
  it('batches: many notices in one window = one phone alert per chat (kinds only) and one email with every command', async () => {
    const { n, phone, mails, advance, ran } = setup();
    n.add(ran('a', 's1', 'npm publish', 'publish', 'npm publish: publishes a package'));
    n.add(ran('b', 's1', 'modal run train.py', 'spend'));
    n.add(ran('c', 's2', 'rm -rf ~/x', 'delete-outside'));
    expect(phone).toEqual([]);
    await advance(N.batchMs);
    expect(phone).toEqual([['s1', 'Ran in Bypass: Publish or deploy, Spend money'], ['s2', 'Ran in Bypass: Delete outside the project']]);
    expect(mails).toHaveLength(1);
    const m = mails[0]!;
    expect(m.key).toBe('re_test');
    expect(m.mail).toMatchObject({ to: ['me@example.com'], from: N.defaultFrom, subject: 'IDX Bypass ran 3 risky commands: Publish or deploy, Spend money, Delete outside the project' });
    for (const s of ['npm publish', 'modal run train.py', 'rm -rf ~/x', 'Chat s1', 'Chat s2', BYPASS_HELD.undo.publish, 'https://mac.tail.ts.net/#/c/s1']) expect(m.mail.text).toContain(s);
    expect(m.mail.html).toContain('https://mac.tail.ts.net/#/c/s2');
    expect(n.entries().map((e) => [e.id, e.told])).toEqual([['c', ['phone', 'email']], ['b', ['phone', 'email']], ['a', ['phone', 'email']]]);
  });

  it('at most one email per gap: later notices wait and go out together; the phone still gets each batch', async () => {
    const { n, phone, mails, advance, ran } = setup();
    n.add(ran('a', 's1', 'npm publish', 'publish'));
    await advance(N.batchMs);
    n.add(ran('b', 's1', 'gh release create v2', 'publish'));
    await advance(N.batchMs);
    n.add(ran('c', 's1', 'vercel --prod', 'publish'));
    await advance(N.batchMs);
    expect(phone).toHaveLength(3);
    expect(mails).toHaveLength(1);
    await advance(N.emailGapMs);
    expect(mails).toHaveLength(2);
    expect(mails[1]!.mail.text).toContain('gh release create v2');
    expect(mails[1]!.mail.text).toContain('vercel --prod');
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
    const c = setup({ bypassNoticeKeyFile: '/keys.env', bypassNoticeEmailFrom: 'IDX <idx@example.org>' });
    c.n.add(c.ran('a', 's1', 'echo "<script>alert(1)</script>" && npm publish', 'publish'));
    await c.advance(N.batchMs);
    expect(c.mails[0]!.key).toBe('re_from_file');
    expect(c.mails[0]!.mail.from).toBe('IDX <idx@example.org>');
    expect(c.mails[0]!.mail.html).not.toContain('<script>');
    expect(c.mails[0]!.mail.html).toContain('&lt;script&gt;');
  });

  it('a long batch lists the first lines and counts the rest; commands are cut', async () => {
    const { n, mails, advance, ran } = setup();
    for (let i = 0; i < N.maxLines + 4; i++) n.add(ran(`r${i}`, 's1', `modal run job${i}.py ${'x'.repeat(N.commandChars)}`, 'spend'));
    await advance(N.batchMs);
    expect(mails[0]!.mail.text).toContain(BYPASS_HELD.copy.emailMore(4));
    expect(mails[0]!.mail.text).not.toContain('x'.repeat(N.commandChars));
  });
});
