import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { APNS_GENERIC, APNS_MAX_BYTES, ApnsChannel, buildApnsBody, decryptApnsPayload, hostAcceptLockScreenDeny, type ApnsTransportRequest } from '../src/phone/apns.js';
import { answerLockScreenDeny, decideLockScreenAnswer, gateLockScreenDeny, lockScreenShowsCommand } from '../src/phone/lock-screen-deny.js';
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
    const posted = JSON.parse(req.body.toString('utf8')) as { aps: { alert: { title: string; body: string }; category: string }; enc: string; route: { permissionId: string; sessionId: string } };
    expect(posted.aps.alert).toEqual({ title: APNS_GENERIC.title, body: APNS_GENERIC.body });
    expect(posted.aps.category).toBe('IDX_APPROVAL');
    const opened = decryptApnsPayload(posted.enc, pushKey);
    expect(opened?.commandPreview).toBe(preview.slice(0, 200));
    expect(opened?.commandPreview?.includes(COMMAND)).toBe(true);
    expect(opened?.body).toBe('high');
    expect(opened?.body.includes(COMMAND)).toBe(false);
    expect(posted.route).toEqual({ permissionId: 'perm-1', sessionId: 's1' });
  });

  it('puts the command on the lock screen only when the setting says to show it', () => {
    expect(lockScreenShowsCommand(null)).toBe(false);
    expect(lockScreenShowsCommand('hide')).toBe(false);
    expect(lockScreenShowsCommand('show')).toBe(true);
    const hidden = buildApnsBody({ project: 'Yard', chat: 'Deploy', commandPreview: COMMAND, permissionId: 'perm-1', risk: 'high', ts: 5, sessionId: 's1', showCommand: false }, randomBytes(32));
    const shown = buildApnsBody({ project: 'Yard', chat: 'Deploy', commandPreview: COMMAND, permissionId: 'perm-1', risk: 'high', ts: 5, sessionId: 's1', showCommand: true }, randomBytes(32));
    const key = randomBytes(32);
    const hiddenBody = buildApnsBody({ project: 'Yard', chat: 'Deploy', commandPreview: COMMAND, permissionId: 'perm-1', risk: 'high', ts: 5, showCommand: false }, key);
    const shownBody = buildApnsBody({ project: 'Yard', chat: 'Deploy', commandPreview: COMMAND, permissionId: 'perm-1', risk: 'high', ts: 5, showCommand: true }, key);
    expect(decryptApnsPayload((JSON.parse(hiddenBody.toString('utf8')) as { enc: string }).enc, key)?.body).toBe('high');
    expect(decryptApnsPayload((JSON.parse(shownBody.toString('utf8')) as { enc: string }).enc, key)?.body).toContain(COMMAND);
    expect(hidden.length).toBeGreaterThan(0);
    expect(shown.length).toBeGreaterThan(0);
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

  it('answers a lock-screen Deny only after the host gate passes', async () => {
    const ts = 1_000_000;
    let answered = 0;
    const answer = async () => { answered += 1; };
    expect(await answerLockScreenDeny({ now: ts + 1, ts, open: true, useAnywhere: true }, answer)).toEqual({ ok: true });
    expect(answered).toBe(1);
    expect(await answerLockScreenDeny({ now: ts + 10 * 60 * 1000 + 1, ts, open: true, useAnywhere: true }, answer)).toEqual({ ok: false, reason: 'expired' });
    expect(await answerLockScreenDeny({ now: ts + 1, ts, open: false, useAnywhere: true }, answer)).toEqual({ ok: false, reason: 'closed' });
    expect(await answerLockScreenDeny({ now: ts + 1, ts, open: true, useAnywhere: false }, answer)).toEqual({ ok: false, reason: 'off' });
    expect(await answerLockScreenDeny({ now: ts + 1, ts: null, open: true, useAnywhere: true }, answer)).toEqual({ ok: false, reason: 'expired' });
    expect(answered).toBe(1);
    expect(gateLockScreenDeny({ now: ts + 1, ts, open: true, useAnywhere: true })).toEqual({ ok: true });
    const fresh = decideLockScreenAnswer(
      { id: 's1', permissionId: 'p1', decision: 'deny', lockScreen: true },
      () => ({ ok: true }),
    );
    expect(fresh).toEqual({ kind: 'forward', params: { id: 's1', permissionId: 'p1', decision: 'deny' } });
    const stale = decideLockScreenAnswer(
      { id: 's1', permissionId: 'p1', decision: 'deny', lockScreen: true },
      () => gateLockScreenDeny({ now: ts + 10 * 60 * 1000 + 1, ts, open: true, useAnywhere: true }),
    );
    expect(stale).toEqual({ kind: 'refuse', reason: 'expired' });
    const allow = decideLockScreenAnswer({ id: 's1', permissionId: 'p1', decision: 'allow', lockScreen: true }, () => ({ ok: true }));
    expect(allow).toEqual({ kind: 'refuse', reason: 'allow' });
    expect(decideLockScreenAnswer({ id: 's1', permissionId: 'p1', decision: 'deny' }, () => { throw new Error('a normal deny is not a lock-screen deny'); })).toEqual({ kind: 'plain' });
    const pipeline = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '../src/phone/pipeline.ts'), 'utf8');
    const gateAt = pipeline.indexOf('decideLockScreenAnswer');
    const forwardAt = pipeline.indexOf('toHost(encodeRequest');
    expect(gateAt).toBeGreaterThan(0);
    expect(forwardAt).toBeGreaterThan(gateAt);
  });
});
