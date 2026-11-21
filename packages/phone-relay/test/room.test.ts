import { describe, expect, it } from 'vitest';
import { KIND_DATA, KIND_HELLO, KIND_OPEN, decodeRelay, encodeRelay } from '../src/frame.js';
import { RoomTable, type Peer } from '../src/room.js';

const A = 'aa'.repeat(16);
const B = 'bb'.repeat(16);

function peer(): { peer: Peer; frames: Uint8Array[]; closed: boolean } {
  const frames: Uint8Array[] = [];
  const box = { frames, closed: false, peer: null as unknown as Peer };
  box.peer = {
    send(frame) { frames.push(frame); },
    close() { box.closed = true; },
  };
  return box;
}

describe('a room forwards opaque frames', () => {
  it('gives a phone a connection id and delivers its payload to the Mac', () => {
    const seen: Uint8Array[] = [];
    const table = new RoomTable({ onPayload: (p) => seen.push(p) });
    const host = peer();
    const phone = peer();
    expect(table.join(A, 'host', host.peer, '1')).toBe('ok');
    expect(table.join(A, 'phone', phone.peer, '2')).toBe('ok');
    const hello = decodeRelay(phone.frames[0]!);
    expect(hello?.kind).toBe(KIND_HELLO);
    const open = decodeRelay(host.frames[0]!);
    expect(open?.kind).toBe(KIND_OPEN);
    const secret = utf8('sealed-not-for-the-relay');
    table.inbound(A, phone.peer, encodeRelay(KIND_DATA, 999n, secret));
    const got = decodeRelay(host.frames[1]!);
    expect(got?.kind).toBe(KIND_DATA);
    expect(got?.conn).toBe(hello?.conn);
    expect(Buffer.from(got?.payload ?? new Uint8Array()).toString()).toBe('sealed-not-for-the-relay');
    expect(Buffer.from(seen[0]!).toString()).toBe('sealed-not-for-the-relay');
  });

  it('keeps two rooms apart and flushes what a phone sent before the Mac joined', () => {
    const table = new RoomTable();
    const phoneA = peer();
    const phoneB = peer();
    table.join(A, 'phone', phoneA.peer);
    table.join(B, 'phone', phoneB.peer);
    table.inbound(A, phoneA.peer, encodeRelay(KIND_DATA, 1n, utf8('only-a')));
    const hostB = peer();
    table.join(B, 'host', hostB.peer);
    expect(hostB.frames.some((f) => Buffer.from(decodeRelay(f)?.payload ?? new Uint8Array()).toString() === 'only-a')).toBe(false);
    const hostA = peer();
    table.join(A, 'host', hostA.peer);
    const payloads = hostA.frames.map((f) => Buffer.from(decodeRelay(f)?.payload ?? new Uint8Array()).toString()).filter(Boolean);
    expect(payloads).toContain('only-a');
  });

  it('replaces the Mac, drops a phone that sends too fast, and closes an oversized frame', () => {
    let now = 1_000;
    const table = new RoomTable({ now: () => now, framesPerSec: 1, burst: 1, maxFrame: 20 });
    const first = peer();
    const phone = peer();
    table.join(A, 'host', first.peer);
    table.join(A, 'phone', phone.peer);
    const next = peer();
    table.join(A, 'host', next.peer);
    expect(first.closed).toBe(true);
    expect(phone.closed).toBe(true);
    const again = peer();
    table.join(A, 'phone', again.peer);
    table.inbound(A, again.peer, encodeRelay(KIND_DATA, 1n, utf8('1')));
    table.inbound(A, again.peer, encodeRelay(KIND_DATA, 1n, utf8('2')));
    expect(again.closed).toBe(true);
    const slow = peer();
    table.join(A, 'phone', slow.peer);
    table.inbound(A, slow.peer, encodeRelay(KIND_DATA, 1n, new Uint8Array(40)));
    expect(slow.closed).toBe(true);
  });

  it('refuses a bad room id and too many connections from one address', () => {
    let now = 5_000;
    const table = new RoomTable({ now: () => now, connectsPerIp: 1 });
    const a = peer();
    const b = peer();
    expect(table.join('nope', 'phone', a.peer)).toBe('bad-room');
    expect(table.join(A, 'phone', a.peer, '9.9.9.9')).toBe('ok');
    expect(table.join(A, 'phone', b.peer, '9.9.9.9')).toBe('limited');
    now += 120_000;
    expect(table.join(B, 'phone', b.peer, '9.9.9.9')).toBe('ok');
  });
});

function utf8(s: string): Uint8Array {
  return new TextEncoder().encode(s);
}
