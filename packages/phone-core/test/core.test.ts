import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Attention, Message, Project, Session, Snooze } from '@idx/protocol/schemas';
import type { WebSocketLike } from '@idx/protocol/rpc';
import {
  Connection, firstSentences, inboxOf, latestResult, normalizeTypedCode, pairOutcome, pairTargetFromTyped, parsePairingUrl, retryDelay, socketUrlOf,
} from '../src/index.ts';

const project = (id: string): Project => ({ id, name: id, path: `/x/${id}`, kind: 'folder', createdAt: 1, lastOpenedAt: 1, pinned: false } as unknown as Project);
const session = (id: string, over: Partial<Session> = {}): Session =>
  ({ id, projectId: 'p', kind: 'claude', title: id, status: 'idle', archived: false, lastEventAt: 1, ...over } as unknown as Session);
const attn = (sessionId: string, kind: Attention['kind'], since: number): Attention => ({ sessionId, projectId: 'p', kind, since } as unknown as Attention);
const msg = (id: string, role: Message['role'], parts: Message['parts'], ts = 1): Message => ({ id, sessionId: 's', role, parts, ts } as Message);

describe('pairing codes from the QR', () => {
  it('reads the origin and the code from <origin>/pair#<code>', () => {
    expect(parsePairingUrl('https://studio.tail1.ts.net/pair#ABCD2345')).toEqual({ origin: 'https://studio.tail1.ts.net', code: 'ABCD2345' });
    expect(parsePairingUrl('http://192.168.1.4:47624/pair#abcd2345')).toEqual({ origin: 'http://192.168.1.4:47624', code: 'ABCD2345' });
    // IDX-1347: a newer Mac's home QR also carries the sealed path's one-time secret in the query; the code still comes from the fragment.
    expect(parsePairingUrl(`http://192.168.1.4:47624/pair?s=${'B'.repeat(43)}#ABCD2345`)).toEqual({ origin: 'http://192.168.1.4:47624', code: 'ABCD2345', link: 'B'.repeat(43) });
    expect(parsePairingUrl('http://192.168.1.4:47624/pair?s=short#ABCD2345')).toEqual({ origin: 'http://192.168.1.4:47624', code: 'ABCD2345' });
  });
  it('refuses anything that is not a pairing code from the Mac', () => {
    for (const bad of [
      'https://studio.tail1.ts.net/pair', 'https://studio.tail1.ts.net/other#ABCD2345', 'ftp://x/pair#ABCD2345', 'javascript:alert(1)//pair#ABCD2345',
      'https://user:pw@x/pair#ABCD2345', 'https://x/pair#ABCD234', 'https://x/pair#ABCD23450', 'https://x/pair#ABCD0O1I', 'not a url', '',
    ]) expect(parsePairingUrl(bad), bad).toBeNull();
  });
  it('typed by hand: https is assumed, spaces and dashes dropped', () => {
    expect(pairTargetFromTyped('studio.tail1.ts.net', 'abcd-2345')).toEqual({ origin: 'https://studio.tail1.ts.net', code: 'ABCD2345' });
    expect(pairTargetFromTyped('https://studio.tail1.ts.net/pair#ABCD2345', '')).toEqual({ origin: 'https://studio.tail1.ts.net', code: 'ABCD2345' });
    expect(pairTargetFromTyped('https://studio.tail1.ts.net/pair#ABCD2345', 'ZZZZZZZZ')).toEqual({ origin: 'https://studio.tail1.ts.net', code: 'ABCD2345' });
    expect(pairTargetFromTyped('', 'ABCD2345')).toBeNull();
    expect(normalizeTypedCode(' ab cd-23 45 ')).toBe('ABCD2345');
    expect(socketUrlOf('https://a.ts.net')).toBe('wss://a.ts.net/ws');
    expect(socketUrlOf('http://10.0.0.2:47624')).toBe('ws://10.0.0.2:47624/ws');
    const room = 'ab'.repeat(16);
    const psk = 'A'.repeat(43);
    const link = `idxr1:wss://relay.example/v1/rooms/${room}#ABCD2345.${psk}`;
    expect(parsePairingUrl(link)).toEqual({
      origin: `relay+wss://relay.example/v1/rooms/${room}`,
      code: 'ABCD2345',
      relay: { socketUrl: `wss://relay.example/v1/rooms/${room}`, psk, roomId: room },
    });
    expect(parsePairingUrl(`idxr1:ws://relay.example/v1/rooms/${room}#ABCD2345.${psk}`)).toBeNull();
    expect(socketUrlOf(`relay+wss://relay.example/v1/rooms/${room}`)).toBe(`wss://relay.example/v1/rooms/${room}/phone`);
    expect(socketUrlOf(`relay+ws://127.0.0.1:9/v1/rooms/${room}`)).toBe(`ws://127.0.0.1:9/v1/rooms/${room}/phone`);
  });
  it('reads the pairing reply like the web pairing page', () => {
    const token = 'a'.repeat(64);
    expect(pairOutcome(200, { ok: true, token, deviceId: 'd1' })).toEqual({ ok: true, token, deviceId: 'd1' });
    expect(pairOutcome(200, { ok: true })).toEqual({ ok: false, error: 'failed' });
    expect(pairOutcome(403, { error: 'wrong' })).toEqual({ ok: false, error: 'wrong' });
    // IDX-746 F2/F3: a 403 the Mac did not explain (unreadable body) is a Mac that is too old, never "wrong code".
    for (const b of [{}, null, 'Forbidden', { error: 5 }]) expect(pairOutcome(403, b)).toEqual({ ok: false, error: 'outdated' });
    expect(pairOutcome(410, {})).toEqual({ ok: false, error: 'expired' });
    expect(pairOutcome(429, {})).toEqual({ ok: false, error: 'limited' });
    expect(pairOutcome(409, {})).toEqual({ ok: false, error: 'full' });
    // The Mac's own reason wins over the status (IDX-674 device finding: a v0.1.57 Mac answers 403 {error:'failed'} to the app).
    expect(pairOutcome(403, { error: 'failed' })).toEqual({ ok: false, error: 'outdated' });
    expect(pairOutcome(403, { error: 'wrong' })).toEqual({ ok: false, error: 'wrong' });
    expect(pairOutcome(429, { error: 'limited' })).toEqual({ ok: false, error: 'limited' });
    expect(pairOutcome(500, { error: 'expired' })).toEqual({ ok: false, error: 'expired' });
    expect(pairOutcome(403, { error: 'nonsense' })).toEqual({ ok: false, error: 'outdated' });
  });
});

describe('the Inbox (IDX-737: Needs you is the only loud thing, one put-away fold)', () => {
  const sessions = {
    a: session('a', { lastEventAt: 50 }),
    b: session('b', { lastEventAt: 90, status: 'needs_you' }),
    c: session('c', { lastEventAt: 70 }),
    d: session('d', { lastEventAt: 80 }),
    e: session('e', { lastEventAt: 60, status: 'error' }),
    old: session('old', { lastEventAt: 99, archived: true }),
    sh: session('sh', { lastEventAt: 99, kind: 'shell' } as Partial<Session>),
  };
  const attention = [attn('e', 'error', 5), attn('b', 'permission', 10), attn('c', 'done', 20), attn('d', 'permission', 1), attn('old', 'permission', 0)];
  const snoozes: Snooze[] = [
    { sessionId: 'a', projectId: 'p', wakeAt: null, since: 1 },
    { sessionId: 'd', projectId: 'p', wakeAt: 100, since: 1 }, // needs you: never folded away
  ];
  const inbox = inboxOf({ sessions, attention, snoozes, projects: [project('p')] });

  it('puts every chat that needs you first, newest by project on top, and nowhere else', () => {
    expect(inbox.needsYou.map((r) => r.session.id)).toEqual(['b', 'e', 'd']);
    expect(inbox.recent.map((r) => r.session.id)).toEqual(['c']);
    expect(inbox.putAway.map((r) => r.session.id)).toEqual(['a']);
  });
  it('marks an unread reply without moving it, and leaves out archived chats and shells', () => {
    expect(inbox.recent.find((r) => r.session.id === 'c')?.unread).toBe(true);
    const all = [...inbox.needsYou, ...inbox.recent, ...inbox.putAway].map((r) => r.session.id);
    expect(all).not.toContain('old');
    expect(all).not.toContain('sh');
  });
});

describe('result cards', () => {
  it('the first one or two sentences, code left out, cut when long', () => {
    expect(firstSentences('Fixed the bug. Tests pass now. Also cleaned up.')).toBe('Fixed the bug. Tests pass now.');
    expect(firstSentences('```ts\nconst x = 1;\n```\nDone: the build is green')).toBe('Done: the build is green');
    // Round 2: a table never prints as raw pipes, a link keeps its words, a quote loses its marker.
    expect(firstSentences('| Viewport | Width |\n| --- | --- |\n| SE | 375 |\n\nThe crop fits now. More later.')).toBe('The crop fits now. More later.');
    expect(firstSentences('> Read [the plan](https://x.test/p) first. Then go.')).toBe('Read the plan first. Then go.');
    expect(firstSentences('## Summary\n- Added `foo` to the list.')).toBe('Added foo to the list.');
    expect(firstSentences('   ')).toBeNull();
    // Version numbers and file names are not sentence ends.
    expect(firstSentences('Wrote the notes for 0.1.58. Kept it short. Done.')).toBe('Wrote the notes for 0.1.58. Kept it short.');
    expect(firstSentences('Edited README.md and app.ts')).toBe('Edited README.md and app.ts');
    expect(firstSentences('x'.repeat(400))!.length).toBeLessThanOrEqual(280);
  });
  it('uses the host summary when the Mac sends one, else the local rule; files from the same turn', () => {
    const files = [{ path: 'a.ts', add: 2, del: 1 }];
    const thread = [
      msg('u1', 'user', [{ type: 'text', text: 'old' }]),
      msg('a1', 'assistant', [{ type: 'text', text: 'Earlier answer.' }]),
      msg('u2', 'user', [{ type: 'text', text: 'do it' }]),
      msg('a2', 'assistant', [{ type: 'text', text: 'All done. Two files changed. More words here.' }], 5),
      msg('a3', 'system', [{ type: 'worked', durationMs: 1, toolCount: 1 }, { type: 'files_changed', files }], 6),
    ];
    expect(latestResult('s', thread)).toEqual({ sessionId: 's', messageId: 'a2', at: 5, summary: 'All done. Two files changed.', files });
    const withHost = [...thread.slice(0, 3), { ...thread[3]!, spokenSummary: 'Done, two files.' } as Message];
    expect(latestResult('s', withHost)?.summary).toBe('Done, two files.');
    expect(latestResult('s', [msg('u', 'user', [{ type: 'text', text: 'hi' }])])).toBeNull();
  });
});

class FakeSocket implements WebSocketLike {
  readyState = 0;
  private readonly l: Record<string, Array<(e: unknown) => void>> = {};
  send(): void { /* not used */ }
  close(): void { this.readyState = 3; for (const f of this.l.close ?? []) f({}); }
  addEventListener(t: string, f: (e: unknown) => void): void { (this.l[t] ??= []).push(f); }
  open(): void { this.readyState = 1; for (const f of this.l.open ?? []) f({}); }
  /** Deliver a frame even after close, the way a late message can arrive on a socket we already replaced. */
  message(data: string): void { for (const f of this.l.message ?? []) f({ data }); }
}

describe('reconnect', () => {
  it('waits longer each time, then repeats the last wait', () => {
    const r = PHONE_REMOTE.app.retryMs;
    expect([0, 1, 2, 3, 4, 5, 50].map(retryDelay)).toEqual([r[0], r[1], r[2], r[3], r[4], r[4], r[4]]);
    expect(retryDelay(-1)).toBe(r[0]);
  });
  it('a closed socket goes offline and retries; a removed phone is unpaired and stops', async () => {
    const sockets: FakeSocket[] = [];
    let paired = true;
    const c = new Connection('wss://x/ws', async () => paired, () => { const s = new FakeSocket(); sockets.push(s); return s; });
    const states: string[] = [];
    c.onState((s) => states.push(s));
    c.start();
    sockets[0]!.close();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.state).toBe('offline');
    await new Promise((r) => setTimeout(r, retryDelay(0) + 50));
    expect(sockets).toHaveLength(2);
    sockets[1]!.open();
    await new Promise((r) => setTimeout(r, 0));
    expect(c.state).toBe('online');
    paired = false;
    c.retryNow();
    c.stop();
    const d = new Connection('wss://x/ws', async () => false, () => { const s = new FakeSocket(); sockets.push(s); return s; });
    d.start();
    sockets.at(-1)!.close();
    await new Promise((r) => setTimeout(r, 0));
    expect(d.state).toBe('unpaired');
    d.stop();
    expect(states).toContain('connecting');
  });

  it('a retry while still connecting does not deliver one update on both sockets', async () => {
    const sockets: FakeSocket[] = [];
    const c = new Connection('wss://x/ws', async () => true, () => { const s = new FakeSocket(); sockets.push(s); return s; });
    let deliveries = 0;
    c.on('terminal.resized', () => { deliveries += 1; });
    c.start();
    expect(c.state).toBe('connecting');
    c.retryNow();
    expect(sockets).toHaveLength(2);
    expect(sockets[0]!.readyState).toBe(3);
    const frame = JSON.stringify({
      jsonrpc: '2.0', method: 'terminal.resized', params: { terminalId: 't', cols: 80, rows: 24 },
    });
    // The replaced socket can still emit; only the current one may apply the update.
    sockets[0]!.message(frame);
    sockets[1]!.open();
    await new Promise((r) => setTimeout(r, 0)); // the socket is in use once it finished opening
    sockets[1]!.message(frame);
    await new Promise((r) => setTimeout(r, 0));
    expect(deliveries).toBe(1);
    expect(c.state).toBe('online');
    expect(sockets).toHaveLength(2);
    c.stop();
  });
});
