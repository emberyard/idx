import {
  actionDigest,
  createNonceLedger,
  equalBytes,
  issueStepUp,
  verifyStepUp,
  type NonceLedger,
  type StepUpChallenge,
  type StepUpDecision,
} from '@idx/link';
import { LINK_HOST } from '@idx/protocol';
import { b64urlDecode } from '../phone/b64url.js';

/** Compact signatures are 64 bytes. Secure Enclave DER varies by a few bytes. Lengths come from `@idx/link`. */
function decodeSignature(s: string): Uint8Array {
  for (let n = LINK_HOST.signatureBytesMin; n <= LINK_HOST.signatureBytesMax; n++) {
    try {
      return b64urlDecode(s, n);
    } catch {
      /* try the next length the enclave might produce */
    }
  }
  throw new Error('bad signature');
}

/**
 * IDX-1185 D14: the Mac checks a Face ID signature against the challenge it issued and still holds.
 * The phone's copy of the message is never an argument. One attempt: `verifyStepUp` spends the nonce
 * before it looks at the signature.
 */
export interface StepUpBook {
  issue(input: { deviceId: string; permissionId: string; decision: StepUpDecision; actionText: string }): StepUpChallenge;
  /**
   * `signatureB64` is the only byte string taken from the phone. The ids and nonce come from `issue`.
   * `actionText` is the host's CURRENT record of the action (command or Bypass line), read at verify time: when it no longer
   * hashes to what the challenge carried, the answer is refused (IDX-1185 review: a command changed after the challenge).
   */
  verify(input: { deviceId: string; permissionId: string; decision: StepUpDecision; signatureB64: string; publicKey: Uint8Array; actionText: string }): 'ok' | 'bad' | 'locked';
  locked(deviceId: string): boolean;
  unlock(deviceId: string): void;
}

export function createStepUpBook(opts: { macId: string; now: () => number; onLock?: ((deviceId: string) => void) | undefined }): StepUpBook {
  const ledger: NonceLedger = createNonceLedger();
  const pending = new Map<string, StepUpChallenge>();
  const fails = new Map<string, number[]>();
  const locked = new Set<string>();
  const key = (deviceId: string, permissionId: string, decision: string): string => `${deviceId}\n${permissionId}\n${decision}`;

  return {
    issue(input) {
      const issued = issueStepUp({ ...input, macId: opts.macId, now: opts.now() });
      pending.set(key(input.deviceId, input.permissionId, input.decision), issued);
      return issued;
    },
    locked(deviceId) {
      return locked.has(deviceId);
    },
    unlock(deviceId) {
      locked.delete(deviceId);
      fails.delete(deviceId);
    },
    verify(input) {
      if (locked.has(input.deviceId)) return 'locked';
      const id = key(input.deviceId, input.permissionId, input.decision);
      const issued = pending.get(id);
      pending.delete(id);
      if (!issued) return 'bad';
      if (!equalBytes(actionDigest(input.actionText), issued.actionSha256)) return noteFail();
      let signature: Uint8Array;
      try {
        signature = decodeSignature(input.signatureB64);
      } catch {
        return noteFail();
      }
      try {
        verifyStepUp({ issued, publicKey: input.publicKey, signature, now: opts.now(), ledger });
        return 'ok';
      } catch {
        return noteFail();
      }

      function noteFail(): 'bad' | 'locked' {
        const now = opts.now();
        const recent = [...(fails.get(input.deviceId) ?? []), now].filter((t) => now - t <= LINK_HOST.stepUpWindowMs);
        fails.set(input.deviceId, recent);
        if (recent.length >= LINK_HOST.stepUpFailures) {
          locked.add(input.deviceId);
          opts.onLock?.(input.deviceId);
          return 'locked';
        }
        return 'bad';
      }
    },
  };
}
