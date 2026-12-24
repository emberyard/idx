import { describe, expect, it } from 'vitest';
import { EMAIL } from '@idx/protocol/config-email';
import { changelogEntry, CHANGELOG } from '@idx/protocol/changelog';
import type { HostSettings } from '@idx/protocol/schemas';
import { BypassNotifier, type NoticeEmail } from '../src/approvals/bypass-notifier.js';
import { EventMailer } from '../src/approvals/event-mailer.js';

const EV = EMAIL.events;
const MIN = 60_000;

/** IDX-957: chat finished / failed, usage limit and release emails. A fake transport: no real email is ever sent. */
function setup(over: Partial<HostSettings> = {}, opts: { focused?: boolean; key?: boolean; version?: string; seen?: string; kind?: string } = {}) {
  let now = Date.UTC(2026, 10, 5, 6, 0, 0);
  let focused = opts.focused ?? false;
  const settings: Partial<HostSettings> = { bypassNoticeEmail: 'me@example.com', ...over };
  let seen = opts.seen ?? '';
  const mails: NoticeEmail[] = [];
  const logs: string[] = [];
  const timers: Array<{ at: number; fn: () => void; id: number }> = [];
  let ids = 0;
  const notifier = new BypassNotifier({
    now: () => now, log: (m) => logs.push(m), env: opts.key === false ? {} : { RESEND_API_KEY: 're_test' },
    settings: { get: () => settings as HostSettings },
    describe: (sid) => ({ project: 'Proj', chat: `Chat ${sid}` }),
    context: () => ({ status: 'done', cli: 'Claude', said: 'All done.' }),
    openBase: async () => 'https://mac.tail.ts.net',
    transport: async (_k, mail) => { mails.push(mail); return 200; },
  });
  const m = new EventMailer({
    now: () => now, log: (x) => logs.push(x), mail: notifier, atMac: () => focused, attention: () => ({ kind: opts.kind ?? 'done', since: now }), version: opts.version ?? '0.1.75',
    settings: { get: () => settings as HostSettings },
    releaseSeen: { get: () => seen, set: (v) => { seen = v; } },
    accountOf: () => 'Claude Max',
    timers: { set: (fn, ms) => { const id = ++ids; timers.push({ at: now + ms, fn, id }); return id; }, clear: (t) => { const i = timers.findIndex((x) => x.id === t); if (i >= 0) timers.splice(i, 1); } },
  });
  const status = (sid: string, s: string) => m.observe('session.event', { sessionId: sid, event: { type: 'status', status: s } });
  // IDX-1883: "finished" comes from the host's one owed notice; a failure still from the chat's status.
  const finished = (sid: string, tookMs = 5 * MIN) => m.observe('chat.finished', { sessionId: sid, projectId: 'p', body: 'All done.', tookMs });
  const run = (sid: string, end: 'done' | 'error', ranMs = 5 * MIN) => { status(sid, 'working'); now += ranMs; status(sid, end); if (end === 'done') finished(sid, ranMs); };
  const advance = async (ms: number) => {
    now += ms;
    for (let t = timers.find((x) => x.at <= now); t; t = timers.find((x) => x.at <= now)) { timers.splice(timers.indexOf(t), 1); t.fn(); }
    await Promise.resolve();
    await notifier.idle();
  };
  return { now: () => now, m, mails, logs, settings, seen: () => seen, status, run, advance, setFocused: (f: boolean) => { focused = f; }, tick: (ms: number) => { now += ms; }, notifier };
}

describe('IDX-957 event emails', () => {
  it('a chat that ran a while and finished gets one email after the batch window', async () => {
    const { m, mails, run, advance } = setup();
    run('s1', 'done');
    expect(mails).toHaveLength(0);
    await advance(EV.batchMs);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toContain('Finished: Chat s1');
    expect(mails[0]!.to).toEqual(['me@example.com']);
    expect(mails[0]!.headers?.['X-IDX-Email']).toBe('chat-finished');
    expect(mails[0]!.html).toContain('https://mac.tail.ts.net');
    void m;
  });

  it('a failure is an alert from the Alerts sender', async () => {
    const { mails, run, advance } = setup();
    run('s1', 'error');
    await advance(EV.batchMs);
    expect(mails[0]!.subject).toContain('Failed');
    expect(mails[0]!.from).toContain('Alerts');
  });

  it('chats that end together become one grouped email, failures first', async () => {
    const { mails, run, advance } = setup();
    run('s1', 'done'); run('s2', 'error'); run('s3', 'done');
    await advance(EV.batchMs);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toBe('2 chats finished, 1 stopped with an error');
    expect(mails[0]!.headers?.['X-IDX-Email']).toBe('chat-digest');
  });

  it('IDX-1883: turns the chat ends by itself are not emails; only the owed notice is', async () => {
    const { mails, status, advance, tick } = setup();
    for (let i = 0; i < 14; i++) { status('s1', 'working'); tick(3 * MIN); status('s1', 'done'); }
    await advance(EV.batchMs);
    expect(mails).toHaveLength(0);
  });

  it('short chats are not news', async () => {
    const { mails, run, advance } = setup();
    run('s1', 'done', EV.minRunMs - 1_000);
    await advance(EV.batchMs);
    expect(mails).toHaveLength(0);
  });

  it('is held while the person is at the Mac, at queue time and at send time, and sent when they step away', async () => {
    const a = setup({}, { focused: true });
    a.run('s1', 'done');
    await a.advance(EV.batchMs);
    expect(a.mails).toHaveLength(0);
    a.setFocused(false);
    a.m.releaseHeld();
    await a.advance(EV.batchMs);
    expect(a.mails).toHaveLength(1);
    const b = setup();
    b.run('s1', 'done');
    b.setFocused(true);
    await b.advance(EV.batchMs);
    expect(b.mails).toHaveLength(0);
  });

  it('at most one email per chat per kind inside the gap, then again after it', async () => {
    const { mails, run, advance, tick } = setup();
    run('s1', 'done'); await advance(EV.batchMs);
    run('s1', 'done'); await advance(EV.batchMs);
    expect(mails).toHaveLength(1);
    tick(EV.perChatGapMs);
    run('s1', 'done'); await advance(EV.batchMs);
    expect(mails).toHaveLength(2);
  });

  it('each kind has its own switch', async () => {
    const { mails, run, advance } = setup({ emailChatFinished: false });
    run('s1', 'done'); run('s2', 'error');
    await advance(EV.batchMs);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toContain('Failed');
    const off = setup({ emailChatFailed: false });
    off.run('s1', 'error'); await off.advance(EV.batchMs);
    expect(off.mails).toHaveLength(0);
  });

  it('caps the day, logs it once, and starts again the next day', async () => {
    const { mails, logs, run, advance, tick } = setup();
    for (let i = 0; i < EV.dailyCap + 3; i++) { run(`c${i}`, 'done'); await advance(EV.batchMs); }
    expect(mails).toHaveLength(EV.dailyCap);
    expect(logs.filter((l) => l.includes('daily cap'))).toHaveLength(1);
    tick(24 * 60 * MIN);
    run('next', 'done'); await advance(EV.batchMs);
    expect(mails).toHaveLength(EV.dailyCap + 1);
  });

  it('sends nothing, and spends no cap, without an address or a key', async () => {
    const noAddr = setup({ bypassNoticeEmail: '' });
    noAddr.run('s1', 'done'); await noAddr.advance(EV.batchMs);
    expect(noAddr.mails).toHaveLength(0);
    const noKey = setup({}, { key: false });
    noKey.run('s1', 'done'); await noKey.advance(EV.batchMs);
    expect(noKey.mails).toHaveLength(0);
  });

  it('a usage limit sends once per account and window, and has its switch', async () => {
    const { m, mails, advance, tick } = setup();
    const limit = (id: string, resetsAt: number) => m.observe('session.event', { sessionId: 's1', event: { type: 'message', message: { id, parts: [{ type: 'notice', kind: 'limit', limitStatus: 'rejected', resetsAt }] } } });
    limit('m1', Date.UTC(2026, 10, 5, 8, 0, 0));
    await advance(0);
    limit('m2', Date.UTC(2026, 10, 5, 8, 0, 0));
    await advance(0);
    expect(mails).toHaveLength(1);
    expect(mails[0]!.subject).toContain('Usage limit: Claude Max reached');
    expect(mails[0]!.headers?.['X-IDX-Email']).toBe('usage-limit');
    tick(EV.limitGapMs);
    limit('m3', Date.UTC(2026, 10, 5, 18, 0, 0));
    await advance(0);
    expect(mails).toHaveLength(2);
    const off = setup({ emailUsageLimit: false });
    off.m.observe('session.event', { sessionId: 's1', event: { type: 'message', message: { id: 'x', parts: [{ type: 'notice', kind: 'limit', limitStatus: 'rejected' }] } } });
    await off.advance(0);
    expect(off.mails).toHaveLength(0);
  });

  it('an allowed-warning notice is not a limit email', async () => {
    const { m, mails, advance } = setup();
    m.observe('session.event', { sessionId: 's1', event: { type: 'message', message: { id: 'w', parts: [{ type: 'notice', kind: 'limit', limitStatus: 'allowed_warning' }] } } });
    await advance(0);
    expect(mails).toHaveLength(0);
  });

  it('the release email: first start only records, a newer version sends once, an older or same one never', async () => {
    const latest = CHANGELOG[0]!.version;
    expect(changelogEntry(latest)).toBeDefined();
    const first = setup({}, { version: latest });
    await first.m.checkRelease();
    expect(first.mails).toHaveLength(0);
    expect(first.seen()).toBe(latest);
    const upgraded = setup({}, { version: latest, seen: '0.0.1' });
    await upgraded.m.checkRelease();
    expect(upgraded.mails).toHaveLength(1);
    expect(upgraded.mails[0]!.from).toContain('Releases');
    expect(upgraded.mails[0]!.subject).toContain(latest);
    await upgraded.m.checkRelease();
    expect(upgraded.mails).toHaveLength(1);
    const downgraded = setup({}, { version: latest, seen: '99.0.0' });
    await downgraded.m.checkRelease();
    expect(downgraded.mails).toHaveLength(0);
    const off = setup({ emailRelease: false }, { version: latest, seen: '0.0.1' });
    await off.m.checkRelease();
    expect(off.mails).toHaveLength(0);
    expect(off.seen()).toBe(latest);
  });
});

describe('IDX-1957 a question that waits while you are away', () => {
  it('one asked again inside the per-chat gap is emailed when the gap ends, not dropped', async () => {
    const { m, mails, advance, now } = setup({}, { kind: 'question' });
    const ask = () => m.observe('attention.changed', { items: [{ sessionId: 's1', kind: 'question', since: now() }] });
    const answer = () => m.observe('attention.changed', { items: [] });
    ask();
    await advance(EV.waitingMs);
    await advance(EV.batchMs);
    expect(mails).toHaveLength(1);
    answer();
    await advance(10 * MIN);
    ask();
    await advance(EV.waitingMs);
    await advance(EV.batchMs);
    expect(mails).toHaveLength(1);
    await advance(EV.perChatGapMs);
    await advance(EV.batchMs);
    expect(mails).toHaveLength(2);
  });
});
