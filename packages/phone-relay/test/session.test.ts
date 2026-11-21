import { randomBytes } from '@noble/ciphers/utils.js';
import { describe, expect, it } from 'vitest';
import { text, utf8 } from '../src/bytes.js';
import { RelayCryptoError, keyIdOf, startHostSession, startPhoneSession, type RelaySession } from '../src/session.js';

const ROOM = 'ab'.repeat(16);

function hostFor(psk: Uint8Array, lookup?: (id: Uint8Array) => Uint8Array | null): RelaySession {
  return startHostSession({
    roomId: ROOM,
    lookup: lookup ?? ((id) => (same(id, keyIdOf(psk)) ? psk.slice() : null)),
  });
}

function same(a: Uint8Array, b: Uint8Array): boolean {
  if (a.length !== b.length) return false;
  let d = 0;
  for (let i = 0; i < a.length; i += 1) d |= a[i]! ^ b[i]!;
  return d === 0;
}

function agree(psk: Uint8Array): { phone: RelaySession; host: RelaySession } {
  const started = startPhoneSession({ psk, roomId: ROOM });
  const host = hostFor(psk);
  const welcome = host.receive(started.hello);
  const confirm = started.session.receive(welcome.reply[0]!);
  host.receive(confirm.reply[0]!);
  return { phone: started.session, host };
}

describe('phone and Mac handshake', () => {
  it('agrees a session and carries a message the other side can read', () => {
    const psk = randomBytes(32);
    const { phone, host } = agree(psk);
    expect(phone.ready).toBe(true);
    expect(host.ready).toBe(true);
    const back = host.receive(phone.send(utf8('hello from the phone')));
    expect(text(back.messages[0]!)).toBe('hello from the phone');
    const again = phone.receive(host.send(utf8('hello from the Mac')));
    expect(text(again.messages[0]!)).toBe('hello from the Mac');
    expect(JSON.stringify(phone)).toBe('"[redacted]"');
  });

  it('refuses a different secret and an unknown key', () => {
    const right = randomBytes(32);
    const wrong = randomBytes(32);
    const phone = startPhoneSession({ psk: right, roomId: ROOM });
    const host = hostFor(right, () => wrong.slice());
    const welcome = host.receive(phone.hello);
    let reason = '';
    try { phone.session.receive(welcome.reply[0]!); } catch (e) { reason = e instanceof RelayCryptoError ? e.reason : ''; }
    expect(reason).toBe('refused');

    const phone2 = startPhoneSession({ psk: right, roomId: ROOM });
    const missing = hostFor(right, () => null);
    let missingReason = '';
    try { missing.receive(phone2.hello); } catch (e) { missingReason = e instanceof RelayCryptoError ? e.reason : ''; }
    expect(missingReason).toBe('unknown-key');
  });

  it('hides plaintext from anyone who only sees the frame', () => {
    const { phone, host } = agree(randomBytes(32));
    const canary = 'host.ping token 0123456789abcdef0123456789abcdef0123456789abcdef0123456789abcdef';
    const frame = phone.send(utf8(canary));
    expect(Buffer.from(frame).toString('utf8')).not.toContain('host.ping');
    expect(Buffer.from(frame).toString('utf8')).not.toContain(canary.slice(-16));
    expect(text(host.receive(frame).messages[0]!)).toBe(canary);
  });

  it('rejects a replayed frame and a skipped counter', () => {
    const { phone, host } = agree(randomBytes(32));
    const frame = phone.send(utf8('once'));
    expect(text(host.receive(frame).messages[0]!)).toBe('once');
    let reason = '';
    try { host.receive(frame); } catch (e) { reason = e instanceof RelayCryptoError ? e.reason : ''; }
    expect(reason).toBe('replay');
    const { phone: phone2, host: host2 } = agree(randomBytes(32));
    phone2.send(utf8('first'));
    const second = phone2.send(utf8('second'));
    expect(() => host2.receive(second)).toThrow(RelayCryptoError);
  });

  it('starts counters again on a new connection with the same secret', () => {
    const psk = randomBytes(32);
    const first = agree(psk);
    first.phone.send(utf8('old'));
    first.phone.wipe();
    first.host.wipe();
    const second = agree(psk);
    expect(text(second.host.receive(second.phone.send(utf8('new'))).messages[0]!)).toBe('new');
  });
});
