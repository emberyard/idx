import { b64urlAny } from './codec.ts';

const PART = 'link.part';
const MAX_PARTS = 22;
const MAX_REPLY = 1024 * 1024;
const PART_BYTES = 48_000;

/**
 * Phone-side reader for the host's relay frames: one JSON-RPC message, a batch, or `link.part` slices.
 * A broken sequence throws and the session closes.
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
      if (msg?.method !== PART) {
        if (this.partial) { this.partial = null; throw new Error('message inside a split reply'); }
        out.push(JSON.stringify(item));
        continue;
      }
      const p = msg.params ?? {};
      const { m, i, n, d } = p;
      if (!Number.isSafeInteger(m) || !Number.isSafeInteger(i) || !Number.isSafeInteger(n) || typeof d !== 'string') { this.partial = null; throw new Error('bad part'); }
      if ((n as number) < 2 || (n as number) > MAX_PARTS) { this.partial = null; throw new Error('part count'); }
      if (i === 0) {
        if (this.partial) { this.partial = null; throw new Error('new reply before the last ended'); }
        this.partial = { m: m as number, n: n as number, next: 0, chunks: [], size: 0 };
      }
      const cur = this.partial;
      if (!cur || cur.m !== m || cur.n !== n || cur.next !== i) { this.partial = null; throw new Error('part out of order'); }
      const chunk = b64urlAny(d);
      if (chunk.length === 0 || chunk.length > PART_BYTES || cur.size + chunk.length > MAX_REPLY) { this.partial = null; throw new Error('part size'); }
      cur.chunks.push(chunk);
      cur.size += chunk.length;
      cur.next += 1;
      if (cur.next === cur.n) {
        const all = new Uint8Array(cur.size);
        let at = 0;
        for (const c of cur.chunks) { all.set(c, at); at += c.length; }
        this.partial = null;
        out.push(new TextDecoder('utf-8', { fatal: true }).decode(all));
      }
    }
    return out;
  }
}
