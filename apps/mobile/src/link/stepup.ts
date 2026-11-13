import './install-random';
import { actionDigest, readStepUpMessage, type StepUpDecision } from '@idx/link';
import { b64urlDecode, b64urlEncode } from './b64';
import type { ApprovalEnclave } from './enclave';

export interface ShownChallenge {
  messageB64: string;
  /** The exact text the signature covers. The screen shows this string and nothing shorter. */
  actionText: string;
  decision: StepUpDecision;
  macId: string;
  deviceId: string;
  permissionId: string;
  /** Unix seconds. The primary stays off once this has passed. */
  expiresAt: number;
  title?: string;
  project?: string;
  cli?: string;
}

export type StepUpSend = (body: { decision: StepUpDecision; stepUp: string; permissionId: string }) => void;

/**
 * Check the Mac's challenge against the card on screen, then ask the enclave.
 * Face ID cancelled: `send` is not called.
 * A mismatch (text, device, decision) is refused and `send` is not called.
 */
export async function confirmStepUp(opts: {
  shown: ShownChallenge;
  enclave: ApprovalEnclave;
  send: StepUpSend;
  nowSec: number;
}): Promise<'sent' | 'cancelled' | 'refused'> {
  let message: Uint8Array;
  try { message = b64urlDecode(opts.shown.messageB64); } catch { return 'refused'; }
  let parsed;
  try { parsed = readStepUpMessage(message); } catch { return 'refused'; }
  if (parsed.macId !== opts.shown.macId) return 'refused';
  if (parsed.deviceId !== opts.shown.deviceId) return 'refused';
  if (parsed.permissionId !== opts.shown.permissionId) return 'refused';
  if (parsed.decision !== opts.shown.decision) return 'refused';
  if (parsed.expiresAtSec <= opts.nowSec) return 'refused';
  const digest = actionDigest(opts.shown.actionText);
  if (digest.length !== parsed.actionSha256.length || digest.some((b, i) => b !== parsed.actionSha256[i])) return 'refused';
  const sig = await opts.enclave.sign(message);
  if (sig === 'cancelled') return 'cancelled';
  opts.send({ decision: parsed.decision, stepUp: b64urlEncode(sig), permissionId: parsed.permissionId });
  return 'sent';
}
