/**
 * Bytes the relay verifies with WebCrypto Ed25519.
 *
 * This file is the relay's copy of the format. It must match `packages/link`
 * after that package finishes security review (pull request 960). The relay
 * does not import `packages/link`. Message bodies are not part of either
 * signed input.
 *
 * Mac challenge (§5.3): Ed25519(nonce ‖ macId)
 *   nonce is the raw 32 bytes from the challenge, macId is UTF-8.
 *
 * Control frame (only the Mac sends these): Ed25519 over the UTF-8 lines
 *   idx-relay-control-v1
 *   <op>            add | remove | drop | sleep | sweep
 *   <deviceId>      empty when the op has none
 *   <tokenHash>     empty when the op has none; lower-case hex SHA-256 of the
 *                   bearer secret's UTF-8 bytes
 *   <macId>
 *   <ts>            decimal milliseconds
 *   <nonce>         base64url, single use
 */

import { utf8 } from './bytes.js';

export const CONTROL_OPS = ['add', 'remove', 'drop', 'sleep', 'sweep'] as const;
export type ControlOp = (typeof CONTROL_OPS)[number];

export function macAuthMessage(nonce: Uint8Array, macId: string): Uint8Array {
  const id = utf8(macId);
  const out = new Uint8Array(nonce.length + id.length);
  out.set(nonce, 0);
  out.set(id, nonce.length);
  return out;
}

export function controlMessage(input: {
  op: ControlOp;
  deviceId: string;
  tokenHash: string;
  macId: string;
  ts: number;
  nonce: string;
}): Uint8Array {
  const text = [
    'idx-relay-control-v1',
    input.op,
    input.deviceId,
    input.tokenHash,
    input.macId,
    String(input.ts),
    input.nonce,
  ].join('\n');
  return utf8(text);
}
