import { createSign, generateKeyPairSync } from 'node:crypto';
import { p256 } from '@noble/curves/nist.js';
import { describe, expect, it } from 'vitest';
import { actionDigest, createNonceLedger, issueStepUp, readStepUpMessage, signStepUp, verifyStepUp } from '../src/index.ts';
import { LinkError } from '../src/errors.ts';

const NOW = 1_700_000_000_000;
const MAC = 'abcdefghijklmnopqrstuvwxyz234567';

function issue(over: Partial<{ permissionId: string; actionText: string; deviceId: string }> = {}, seed = 1) {
  return issueStepUp({
    macId: MAC,
    deviceId: over.deviceId ?? 'phone-1',
    permissionId: over.permissionId ?? 'perm-1',
    decision: 'allow',
    actionText: over.actionText ?? 'pnpm test',
    now: NOW,
    randomBytes: () => Uint8Array.from({ length: 32 }, (_, i) => i + seed),
  });
}

/** Signs like the Secure Enclave: X9.62 DER, S not normalised. */
function enclaveLikeKey() {
  const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const raw = new Uint8Array(publicKey.export({ format: 'der', type: 'spki' }).subarray(-65));
  return { publicKey: raw, sign: (m: Uint8Array) => new Uint8Array(createSign('SHA256').update(m).sign(privateKey)) };
}

describe('step-up challenge', () => {
  it('verifies once, then rejects reuse, expiry and a flipped signature', () => {
    const { secretKey, publicKey } = p256.keygen();
    const ledger = createNonceLedger();
    const issued = issue();
    const signature = signStepUp(secretKey, issued.message);
    verifyStepUp({ issued, publicKey, signature, now: NOW + 1000, ledger });
    expect(() => verifyStepUp({ issued, publicKey, signature, now: NOW + 2000, ledger })).toThrowError(/reused/);
    const late = issue({}, 2);
    const lateSig = signStepUp(secretKey, late.message);
    expect(() => verifyStepUp({ issued: late, publicKey, signature: lateSig, now: NOW + 60_000, ledger })).toThrowError(/expired/);
    const third = issue({}, 3);
    const flipped = signStepUp(secretKey, third.message);
    flipped[10]! ^= 0x01;
    expect(() => verifyStepUp({ issued: third, publicKey, signature: flipped, now: NOW, ledger })).toThrowError(/bad_signature/);
    // One attempt per challenge: the good signature after a bad one is refused.
    expect(() => verifyStepUp({ issued: third, publicKey, signature: signStepUp(secretKey, third.message), now: NOW, ledger })).toThrowError(/reused/);
  });

  it('accepts Secure Enclave style DER signatures, including high-S (was rejected before review)', () => {
    const key = enclaveLikeKey();
    let highS = 0;
    for (let i = 0; i < 24; i++) {
      const issued = issue({}, 10 + i);
      const der = key.sign(issued.message);
      if (p256.Signature.fromBytes(der, 'der').hasHighS()) highS++;
      verifyStepUp({ issued, publicKey: key.publicKey, signature: der, now: NOW, ledger: createNonceLedger() });
      const compact = p256.Signature.fromBytes(der, 'der').toBytes('compact');
      verifyStepUp({ issued, publicKey: key.publicKey, signature: compact, now: NOW, ledger: createNonceLedger() });
    }
    expect(highS).toBeGreaterThan(0);
  });

  it('a signature for one request, command or device never approves another', () => {
    const { secretKey, publicKey } = p256.keygen();
    const a = issue({ permissionId: 'perm-A', actionText: 'ls' }, 40);
    const sigA = signStepUp(secretKey, a.message);
    const variants = [
      issue({ permissionId: 'perm-B', actionText: 'ls' }, 40),
      issue({ permissionId: 'perm-A', actionText: 'rm -rf ~' }, 40),
      issue({ permissionId: 'perm-A', actionText: 'ls', deviceId: 'phone-2' }, 40),
      issue({ permissionId: 'perm-A', actionText: 'ls' }, 41),
    ];
    for (const issued of variants) {
      expect(() => verifyStepUp({ issued, publicKey, signature: sigA, now: NOW, ledger: createNonceLedger() })).toThrowError(/bad_signature/);
    }
    // The Mac verifies against its own issued record; a record whose bytes disagree is refused.
    const forged = { ...a, actionSha256: actionDigest('rm -rf ~') };
    expect(() => verifyStepUp({ issued: forged, publicKey, signature: sigA, now: NOW, ledger: createNonceLedger() })).toThrowError(/malformed/);
  });

  it('the phone can parse and check every field before Face ID; non-canonical bytes are refused', () => {
    const issued = issue({ actionText: 'git push' });
    const parsed = readStepUpMessage(issued.message);
    expect(parsed.permissionId).toBe('perm-1');
    expect(parsed.actionSha256).toEqual(actionDigest('git push'));
    expect(parsed.expiresAtSec).toBe(issued.expiresAtSec);
    const bad = new Uint8Array(issued.message);
    bad[bad.length - 9]! ^= 1; // nonce byte: still parses, different nonce
    expect(readStepUpMessage(bad).nonce).not.toEqual(issued.nonce);
    expect(() => readStepUpMessage(issued.message.subarray(0, issued.message.length - 1))).toThrow(LinkError);
    expect(() => readStepUpMessage(new Uint8Array([...issued.message, 0]))).toThrow(LinkError);
  });

  it('the nonce ledger forgets expired entries', () => {
    const ledger = createNonceLedger();
    for (let i = 0; i < 100; i++) ledger.consume(Uint8Array.from({ length: 32 }, () => i), Math.floor(NOW / 1000) + 60, NOW);
    expect(ledger.size).toBe(100);
    ledger.consume(new Uint8Array(32).fill(255), Math.floor(NOW / 1000) + 200, NOW + 61_000);
    expect(ledger.size).toBe(1);
  });
});
