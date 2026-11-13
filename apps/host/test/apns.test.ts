import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { APNS_GENERIC, APNS_MAX_BYTES, ApnsChannel, buildApnsBody, decryptApnsPayload, hostAcceptLockScreenDeny, type ApnsTransportRequest } from '../src/phone/apns.js';
import { b64urlEncode } from '../src/phone/b64url.js';

const COMMAND = 'rm -rf /tmp/idx-secret-preview-UNIQUE';

function fakeSecrets(rows: Record<string, string>) {
  return {
    async whenUnlocked() {},
    read(ref: string) { const v = rows[ref]; if (v === undefined) throw new Error('missing'); return v; },
    put() { return 'x'; },
    remove() {},
  };
}

function p8(): { pem: string } {
  const { privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  return { pem: privateKey.export({ type: 'pkcs8', format: 'pem' }).toString() };
}

describe('APNs lock-screen push', () => {
  it('posts at most 4096 bytes and keeps the command out of the clear wire bytes', async () => {
    const pushKey = randomBytes(32);
    const auth = p8();
    const seen: ApnsTransportRequest[] = [];
    const transport = { async send(req: ApnsTransportRequest) { seen.push(req); return { status: 200, body: '' }; } };
    const channel = new ApnsChannel({
      secrets: fakeSecrets({
        auth: JSON.stringify({ v: 1, p8: auth.pem, keyId: 'KEYID12345', teamId: 'TEAMID1234' }),
        push: JSON.stringify({ v: 1, k: b64urlEncode(pushKey) }),
      }),
      authRef: () => 'auth',
      pushRef: () => 'push',
      useAnywhere: () => true,
      now: () => 1_700_000_000_000,
      transport,
      topic: 'dev.emberyard.idx.phone',
    });
    const target = channel.accept({ token: 'ab'.repeat(32), deviceId: 'phone-1' });
    const preview = COMMAND + 'x'.repeat(400);
    const res = await channel.send(target, { v: 1, kind: 'approval', title: 'IDX', body: 'A chat needs you', url: '/', tag: 'p1', badge: 1 }, {
      urgency: 'high',
      apns: { project: 'Yard', chat: 'Deploy', commandPreview: preview, permissionId: 'perm-1', risk: 'high', ts: 1_700_000_000_000, sessionId: 's1' },
    });
    expect(res.status).toBe(200);
    expect(seen).toHaveLength(1);
    const req = seen[0]!;
    expect(req.body.length).toBeLessThanOrEqual(APNS_MAX_BYTES);
    const wire = Buffer.concat([req.body, Buffer.from(JSON.stringify(req.headers), 'utf8'), Buffer.from(req.url, 'utf8')]);
    expect(wire.includes(Buffer.from(COMMAND))).toBe(false);
    expect(req.headers.authorization?.startsWith('bearer ')).toBe(true);
    expect(req.headers['apns-collapse-id']).toBe('perm-1');
    expect(req.headers['apns-expiration']).toBe(String(1_700_000_000 + 600));
    const posted = JSON.parse(req.body.toString('utf8')) as { aps: { alert: { title: string; body: string }; category: string }; enc: string };
    expect(posted.aps.alert).toEqual({ title: APNS_GENERIC.title, body: APNS_GENERIC.body });
    expect(posted.aps.category).toBe('IDX_APPROVAL');
    const opened = decryptApnsPayload(posted.enc, pushKey);
    expect(opened?.commandPreview).toBe(preview.slice(0, 200));
    expect(opened?.commandPreview?.includes(COMMAND)).toBe(true);
  });

  it('does not call the transport while Use anywhere is off', async () => {
    let called = 0;
    const channel = new ApnsChannel({
      secrets: fakeSecrets({}),
      authRef: () => null,
      pushRef: () => null,
      useAnywhere: () => false,
      now: () => 0,
      transport: { async send() { called += 1; return { status: 200, body: '' }; } },
    });
    const target = channel.accept({ token: 'cd'.repeat(32), deviceId: 'phone-1' });
    const res = await channel.send(target, { v: 1, kind: 'approval', title: 't', body: 'b', url: '/', tag: 't', badge: 0 }, {
      urgency: 'high',
      apns: { project: 'P', chat: 'C', commandPreview: COMMAND, permissionId: 'p', risk: 'low', ts: 1 },
    });
    expect(res.deferred).toBe(true);
    expect(called).toBe(0);
  });

  it('a wrong push key stays on the generic text', () => {
    const body = buildApnsBody({ project: 'Yard', chat: 'Deploy', commandPreview: COMMAND, permissionId: 'perm-1', risk: 'high', ts: 5, sessionId: 's1' }, randomBytes(32));
    const enc = (JSON.parse(body.toString('utf8')) as { enc: string }).enc;
    expect(decryptApnsPayload(enc, randomBytes(32))).toBeNull();
    const shown = decryptApnsPayload(enc, randomBytes(32)) ?? APNS_GENERIC;
    expect(shown).toEqual({ title: 'IDX', body: 'A chat needs you' });
    expect(JSON.stringify(shown).includes(COMMAND)).toBe(false);
  });

  it('refuses a stale lock-screen Deny', () => {
    const ts = 1_000_000;
    expect(hostAcceptLockScreenDeny({ now: ts + 10 * 60 * 1000, ts, open: true, useAnywhere: true })).toEqual({ ok: true });
    expect(hostAcceptLockScreenDeny({ now: ts + 10 * 60 * 1000 + 1, ts, open: true, useAnywhere: true })).toEqual({ ok: false, reason: 'expired' });
    expect(hostAcceptLockScreenDeny({ now: ts + 1, ts, open: false, useAnywhere: true })).toEqual({ ok: false, reason: 'closed' });
    expect(hostAcceptLockScreenDeny({ now: ts + 1, ts, open: true, useAnywhere: false })).toEqual({ ok: false, reason: 'off' });
  });
});
