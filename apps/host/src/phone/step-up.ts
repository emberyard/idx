import { createHash } from 'node:crypto';
import { createNonceLedger, issueStepUp, verifyStepUp, type NonceLedger, type StepUpChallenge } from '@idx/link';
import { PHONE_REMOTE } from '@idx/protocol/config';

/**
 * IDX-1335 (security review finding 5): the Mac side of Run without asking from a phone. The phone asks for a challenge for one chat and one
 * action (`phone.stepUp.start`), Face ID on the phone unlocks the key it registered when it paired, and the signature comes back with the
 * mode change as `stepUp: { id, signature }`. The Mac checks it against the challenge it issued and still holds (never against bytes the
 * phone sends), for that phone, that chat and that action, within 60 seconds, once (`@idx/link` `verifyStepUp`).
 */
export type StepUpAction = 'setMode' | 'create' | 'quickStart' | 'answer';

/** What the challenge is bound to: the action and its target (a chat id, a project id, or a permission id). */
export interface StepUpTarget { action: StepUpAction; target: string }

export interface StepUpProof { id: string; signature: string }

export interface IssuedStepUp { id: string; message: string; actionText: string; expiresAtSec: number; macId: string }

const ACTIONS = new Set<StepUpAction>(['setMode', 'create', 'quickStart', 'answer']);
const ID_RE = /^[A-Za-z0-9_-]{1,100}$/;

/** The line the phone shows (and whose digest is signed). Plain words: the action and what it acts on. */
export function stepUpActionText(t: StepUpTarget): string {
  const what = t.action === 'answer' ? 'this request' : t.action === 'setMode' ? 'this chat' : t.action === 'create' ? 'a new chat in this project' : 'a new quick chat';
  return `Run without asking: ${what} (${t.action} ${t.target})`;
}

/** The step-up permission id: the action and its target, so a challenge for one chat cannot move another one. */
const bound = (t: StepUpTarget): string => `${t.action}-${t.target}`.slice(0, 128);

const b64 = (bytes: Uint8Array): string => Buffer.from(bytes).toString('base64');
const fromB64 = (s: string): Uint8Array | null => {
  if (typeof s !== 'string' || s.length === 0 || s.length > 200 || !/^[A-Za-z0-9+/]+={0,2}$/.test(s)) return null;
  return new Uint8Array(Buffer.from(s, 'base64'));
};

/** A P-256 public key in SEC1 form (33 compressed or 65 uncompressed bytes), as base64. Anything else is not a step-up key. */
export function validStepUpKey(key: unknown): key is string {
  if (typeof key !== 'string' || !PHONE_REMOTE.stepUp.keyPattern.test(key)) return false;
  const raw = fromB64(key);
  return raw !== null && ((raw.length === 33 && (raw[0] === 2 || raw[0] === 3)) || (raw.length === 65 && raw[0] === 4));
}

export class PhoneStepUp {
  private readonly open = new Map<string, { deviceId: string; bind: string; challenge: StepUpChallenge }>();
  private readonly ledger: NonceLedger = createNonceLedger();
  private seq = 0;

  constructor(private readonly d: { macId: () => string; now: () => number; random?: ((n: number) => Uint8Array) | undefined }) {}

  /** A fresh challenge for this phone and this action. Old ones of the same phone and target are dropped. */
  issue(deviceId: string, t: StepUpTarget): IssuedStepUp | null {
    if (!ACTIONS.has(t.action) || !ID_RE.test(t.target) || !ID_RE.test(deviceId)) return null;
    const now = this.d.now();
    this.sweep(now);
    const bind = bound(t);
    for (const [k, v] of this.open) if (v.deviceId === deviceId && v.bind === bind) this.open.delete(k);
    if (this.open.size >= PHONE_REMOTE.stepUp.maxOpen) return null;
    const actionText = stepUpActionText(t);
    const challenge = issueStepUp({ macId: this.d.macId(), deviceId, permissionId: bind, decision: 'bypass', actionText, now, ...(this.d.random ? { randomBytes: this.d.random } : {}) });
    const id = createHash('sha256').update(challenge.nonce).update(String(++this.seq)).digest('hex').slice(0, 32);
    this.open.set(id, { deviceId, bind, challenge });
    return { id, message: b64(challenge.message), actionText, expiresAtSec: challenge.expiresAtSec, macId: challenge.macId };
  }

  /**
   * True only for a signature, by this phone's registered key, over the challenge the Mac issued to this phone for exactly this action and
   * target, before it expired, the first time. The challenge is gone after one attempt, right or wrong.
   */
  verify(deviceId: string, publicKey: string | undefined, t: StepUpTarget, proof: unknown): boolean {
    const p = proof as Partial<StepUpProof> | null;
    if (!p || typeof p !== 'object' || typeof p.id !== 'string' || typeof p.signature !== 'string') return false;
    const held = this.open.get(p.id);
    this.open.delete(p.id);
    if (!held || held.deviceId !== deviceId || held.bind !== bound(t) || !publicKey) return false;
    const key = fromB64(publicKey);
    const signature = fromB64(p.signature);
    if (!key || !signature) return false;
    try {
      verifyStepUp({ issued: held.challenge, publicKey: key, signature, now: this.d.now(), ledger: this.ledger });
      return true;
    } catch {
      return false; // LinkError: expired, reused, malformed or a bad signature
    }
  }

  private sweep(now: number): void {
    for (const [k, v] of this.open) if (v.challenge.expiresAtSec * 1000 <= now) this.open.delete(k);
  }
}
