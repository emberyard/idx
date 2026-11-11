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
import { RpcError, RpcErrorCode } from '@idx/protocol/rpc';
import { b64urlDecode, b64urlEncode } from '../phone/b64url.js';
import type { PhoneStore } from '../phone/phone-store.js';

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
      // Unanswered challenges die with their 60 s expiry; a device holds a few at most.
      const nowSec = opts.now() / LINK_HOST.msPerSec;
      for (const [k, c] of pending) if (c.expiresAtSec <= nowSec) pending.delete(k);
      const mine = [...pending.keys()].filter((k) => k.startsWith(`${input.deviceId}\n`));
      if (mine.length >= LINK_HOST.maxOpenChallenges) pending.delete(mine[0]!);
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

/** What the host knows about a request waiting now. Read from the session service, never from the phone. */
export interface StepUpFacts {
  risk: (sessionId: string, permissionId: string) => 'low' | 'medium' | 'high' | 'held' | null;
  actionText: (sessionId: string, permissionId: string, decision: StepUpDecision) => string | null;
}

/** A relay caller, as the transport (never the params) describes it. */
interface StepUpCaller { deviceId: string; channel?: string | undefined; kind?: string | undefined; answersLocked?: boolean | undefined }

const refusal = (message: string): RpcError => new RpcError(RpcErrorCode.Forbidden, message);

/**
 * IDX-1185 (spec §5.6, D13, D14): host-issued Face ID challenges for a relay device. `challenge` answers the link-only
 * method `link.stepUp {sessionId, permissionId?, decision}`; `guard` is what `guardCall` uses to check the answer.
 * Lockout (5 bad signatures in 10 min, §5.11) is written to the phone store, so a host restart does not clear it;
 * only "Turn remote answers back on" on the Mac does (`PhoneStore.unlockAnswers`).
 */
export function createStepUpService(opts: { macId: () => string | null; now: () => number; store: PhoneStore; facts: StepUpFacts }) {
  let book: StepUpBook | null = null;
  let bookMac: string | null = null;
  const current = (): StepUpBook | null => {
    const id = opts.macId();
    if (!id) return null;
    if (!book || bookMac !== id) { book = createStepUpBook({ macId: id, now: opts.now }); bookMac = id; }
    return book;
  };
  const device = (id: string) => opts.store.devices().find((d) => d.id === id);

  const guard = {
    now: opts.now,
    risk: opts.facts.risk,
    actionText: opts.facts.actionText,
    verify(input: { deviceId: string; permissionId: string; decision: StepUpDecision; signatureB64: string; actionText: string }): 'ok' | 'bad' | 'locked' {
      const d = device(input.deviceId);
      if (!d || d.answersLocked === true) return 'locked';
      if (!d.approvalPub || d.kind !== 'native') return 'bad';
      const b = current();
      if (!b) return 'bad';
      let publicKey: Uint8Array;
      try { publicKey = b64urlDecode(d.approvalPub); } catch { return 'bad'; }
      const verdict = b.verify({ ...input, publicKey });
      if (verdict === 'ok') return 'ok';
      const noted = opts.store.noteStepUpFailure(d.id, opts.now(), LINK_HOST.stepUpWindowMs, LINK_HOST.stepUpFailures);
      return noted.locked || verdict === 'locked' ? 'locked' : 'bad';
    },
  };

  async function challenge(caller: StepUpCaller, params: unknown): Promise<{ message: string; actionText: string; decision: StepUpDecision; expiresAt: number }> {
    if (caller.channel !== 'relay' || caller.kind !== 'native') throw refusal(LINK_HOST.copy.browserStepUp);
    const d = device(caller.deviceId);
    if (!d || d.answersLocked === true) throw refusal(LINK_HOST.copy.stepUpLocked);
    if (!d.approvalPub) throw refusal(LINK_HOST.copy.stepUpRequired);
    const p = (typeof params === 'object' && params !== null ? params : {}) as { sessionId?: unknown; permissionId?: unknown; decision?: unknown };
    const decision = p.decision;
    if (decision !== 'allow' && decision !== 'always' && decision !== 'bypass') throw refusal(LINK_HOST.copy.stepUpUnknown);
    const sessionId = typeof p.sessionId === 'string' ? p.sessionId : '';
    const permissionId = decision === 'bypass' ? sessionId : typeof p.permissionId === 'string' ? p.permissionId : '';
    if (!sessionId || !permissionId) throw refusal(LINK_HOST.copy.stepUpUnknown);
    if (decision === 'allow') {
      const risk = opts.facts.risk(sessionId, permissionId);
      if (risk === null) throw refusal(LINK_HOST.copy.stepUpUnknown);
      if (risk !== 'high' && risk !== 'held') throw refusal(LINK_HOST.copy.stepUpNotNeeded);
    }
    const actionText = opts.facts.actionText(sessionId, permissionId, decision);
    if (actionText === null) throw refusal(LINK_HOST.copy.stepUpUnknown);
    const b = current();
    if (!b) throw refusal(LINK_HOST.copy.notConnected);
    let issued: StepUpChallenge;
    try { issued = b.issue({ deviceId: d.id, permissionId, decision, actionText }); } catch { throw refusal(LINK_HOST.copy.stepUpUnknown); }
    // The phone parses `message` (readStepUpMessage), checks every field and SHA-256(actionText) against it, shows
    // actionText, and the Secure Enclave signs `message` after Face ID.
    return { message: b64urlEncode(issued.message), actionText, decision, expiresAt: issued.expiresAtSec * LINK_HOST.msPerSec };
  }

  return { guard, local: { challenge } };
}
