import { LINK_HOST } from '@idx/protocol';
import { b64urlDecode, b64urlEncode } from './b64url.js';

/**
 * IDX-1185 (second review): what one Noise frame's plaintext carries from the Mac to a relay phone (D2 completed).
 *
 * - One JSON-RPC message, as before; or
 * - a JSON array of them (a JSON-RPC 2.0 batch), in the order the Mac produced them. The Mac packs messages that queued
 *   while the relay's rate limit held it back, so a busy chat costs few relay frames;
 * - a reply larger than one frame travels as consecutive `link.part` notifications
 *   (`{m, i, n, d}`: message number, part index, part count, base64url of that slice of the UTF-8 bytes). Parts of one
 *   message are always contiguous and in order. At most `LINK_HOST.maxReplyBytes` in all; a larger reply is refused
 *   with an explicit error for its id, never dropped silently.
 * - `link.dropped {events}`: the Mac shed that many pushed events (never a reply) because this phone could not keep up.
 *   The phone should re-read what it shows.
 *
 * The phone sends one JSON-RPC message per frame (no batches, no parts). `FrameReader` is the phone-side contract; the
 * host's tests use it, and the iPhone app (L4) implements the same rules.
 */

export interface OutMsg {
  text: string;
  bytes: number;
  /** A pushed event: may be shed under pressure. Replies never are. */
  droppable: boolean;
  /** The `link.dropped` notice (replaced, not stacked). */
  notice?: true | undefined;
}

const enc = new TextEncoder();
const dec = new TextDecoder('utf-8', { fatal: true });

export const utf8Bytes = (text: string): number => enc.encode(text).length;

const PART_ENVELOPE = (m: number, i: number, n: number, d: string): string =>
  JSON.stringify({ jsonrpc: '2.0', method: LINK_HOST.partMethod, params: { m, i, n, d } });

/** Splits a message too large for one frame. Null when it is larger than `maxReplyBytes` (the caller refuses it). */
export function partsOf(text: string, m: number): string[] | null {
  const bytes = enc.encode(text);
  if (bytes.length > LINK_HOST.maxReplyBytes) return null;
  const n = Math.ceil(bytes.length / LINK_HOST.partBytes);
  const out: string[] = [];
  for (let i = 0; i < n; i++) out.push(PART_ENVELOPE(m, i, n, b64urlEncode(bytes.subarray(i * LINK_HOST.partBytes, (i + 1) * LINK_HOST.partBytes))));
  return out;
}

export const droppedNotice = (events: number): string => JSON.stringify({ jsonrpc: '2.0', method: LINK_HOST.droppedMethod, params: { events } });

/** An explicit error in place of a reply that is too large to carry (never silent). */
export function tooLargeError(text: string): string | null {
  let id: unknown = null;
  try { id = (JSON.parse(text) as { id?: unknown }).id ?? null; } catch { return null; }
  if (id === null) return null;
  return JSON.stringify({ jsonrpc: '2.0', id, error: { code: LINK_HOST.tooLargeCode, message: LINK_HOST.copy.tooLarge } });
}

/**
 * Takes messages from the front of `queue` that fit in one frame. One message goes as itself; several go as a batch.
 * Every queued message is at most `maxRpcBytes` (larger ones were split into parts), so at least one is always taken.
 */
export function pack(queue: OutMsg[]): { text: string; taken: OutMsg[] } {
  const first = queue.shift()!;
  const taken = [first];
  let size = first.bytes + 2; // "[" + "]"
  while (queue.length > 0 && size + queue[0]!.bytes + 1 <= LINK_HOST.maxRpcBytes) {
    const next = queue.shift()!;
    size += next.bytes + 1;
    taken.push(next);
  }
  return { text: taken.length === 1 ? first.text : `[${taken.map((t) => t.text).join(',')}]`, taken };
}

/**
 * The phone's reader (contract for L4; the host's tests use it). Bounded: one message in reassembly at a time, at most
 * `maxParts` parts and `maxReplyBytes` bytes; parts must be contiguous and in order. Anything else discards the partial
 * message and throws, and the phone should treat that as a broken session.
 */
export class FrameReader {
  private partial: { m: number; n: number; next: number; chunks: Uint8Array[]; size: number } | null = null;

  read(plain: string): string[] {
    const parsed = JSON.parse(plain) as unknown;
    const items = Array.isArray(parsed) ? parsed : [parsed];
    if (items.length === 0) throw new Error('empty batch');
    const out: string[] = [];
    for (const item of items) {
      const msg = item as { method?: unknown; params?: { m?: unknown; i?: unknown; n?: unknown; d?: unknown } };
      if (msg?.method !== LINK_HOST.partMethod) {
        if (this.partial) { this.partial = null; throw new Error('message inside a split reply'); }
        out.push(JSON.stringify(item));
        continue;
      }
      const p = msg.params ?? {};
      const { m, i, n, d } = p;
      if (!Number.isSafeInteger(m) || !Number.isSafeInteger(i) || !Number.isSafeInteger(n) || typeof d !== 'string') { this.partial = null; throw new Error('bad part'); }
      if ((n as number) < 2 || (n as number) > LINK_HOST.maxParts) { this.partial = null; throw new Error('part count'); }
      if (i === 0) {
        if (this.partial) { this.partial = null; throw new Error('new reply before the last ended'); }
        this.partial = { m: m as number, n: n as number, next: 0, chunks: [], size: 0 };
      }
      const cur = this.partial;
      if (!cur || cur.m !== m || cur.n !== n || cur.next !== i) { this.partial = null; throw new Error('part out of order'); }
      const chunk = b64urlDecode(d);
      if (chunk.length === 0 || chunk.length > LINK_HOST.partBytes || cur.size + chunk.length > LINK_HOST.maxReplyBytes) { this.partial = null; throw new Error('part size'); }
      cur.chunks.push(chunk);
      cur.size += chunk.length;
      cur.next += 1;
      if (cur.next === cur.n) {
        const all = new Uint8Array(cur.size);
        let at = 0;
        for (const c of cur.chunks) { all.set(c, at); at += c.length; }
        this.partial = null;
        out.push(dec.decode(all));
      }
    }
    return out;
  }
}
