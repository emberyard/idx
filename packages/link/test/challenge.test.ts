import { p256 } from '@noble/curves/nist.js';
import { describe, expect, it } from 'vitest';
import { createNonceLedger, issueStepUp, signStepUp, verifyStepUp } from '../src/index.ts';
import { LinkError } from '../src/errors.ts';

const NOW = 1_700_000_000_000;

describe('step-up challenge', () => {
  it('verifies a fresh signature once and rejects expiry and reuse', () => {
    const { secretKey, publicKey } = p256.keygen();
    const issued = issueStepUp({
      macId: 'abcdefghijklmnopqrstuvwxyz234567',
      deviceId: 'phone-1',
      permissionId: 'perm-1',
      decision: 'allow',
      now: NOW,
      randomBytes: () => Uint8Array.from({ length: 32 }, (_, i) => i + 1),
    });
    const signature = signStepUp(secretKey, issued.message);
    verifyStepUp({ publicKey, signature, message: issued.message, now: NOW + 1000 });
    const ledger = createNonceLedger();
    ledger.consume(issued.message);
    expect(() => ledger.consume(issued.message)).toThrowError(/reused/);
    expect(() => verifyStepUp({ publicKey, signature, message: issued.message, now: NOW + 60_000 })).toThrow(LinkError);
    const flipped = new Uint8Array(signature);
    flipped[0]! ^= 0xff;
    expect(() => verifyStepUp({ publicKey, signature: flipped, message: issued.message, now: NOW })).toThrow(LinkError);
  });
});
