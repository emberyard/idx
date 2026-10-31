import type { z } from 'zod';

/**
 * IDX-746 (R3): tolerant decoding for a client that may be older than the host. A result is parsed against the client's own schema;
 * when that fails, every list item that caused an issue (an enum value this build does not know, a new required-looking shape) is
 * dropped and counted, and the rest is parsed again. A list is therefore never lost because of one item. A failure that is not inside a
 * list item (the top-level shape is wrong) still fails: there is nothing safe to show.
 */
export interface LenientResult<T> { ok: true; data: T; dropped: number }

const MAX_ROUNDS = 50;

export function decodeLenient<T>(schema: z.ZodType<T>, value: unknown): LenientResult<T> | { ok: false } {
  const first = schema.safeParse(value);
  if (first.success) return { ok: true, data: first.data, dropped: 0 };
  let current: unknown;
  try { current = JSON.parse(JSON.stringify(value)) as unknown; } catch { return { ok: false }; }
  let dropped = 0;
  let issues = first.error.issues;
  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    // The innermost array item on each issue's path is the one to drop.
    const drops = new Map<unknown[], Set<number>>();
    for (const issue of issues) {
      const path = issue.path;
      let found = false;
      for (let k = path.length - 1; k >= 0 && !found; k -= 1) {
        const seg = path[k];
        if (typeof seg !== 'number') continue;
        let node: unknown = current;
        for (let i = 0; i < k && node !== undefined && node !== null; i += 1) node = (node as Record<PropertyKey, unknown>)[path[i] as PropertyKey];
        if (Array.isArray(node) && seg >= 0 && seg < node.length) {
          const set = drops.get(node) ?? new Set<number>();
          drops.set(node, set);
          set.add(seg);
          found = true;
        }
      }
      if (!found) return { ok: false };
    }
    if (drops.size === 0) return { ok: false };
    for (const [arr, idxs] of drops) {
      for (const i of [...idxs].sort((a, b) => b - a)) { arr.splice(i, 1); dropped += 1; }
    }
    const next = schema.safeParse(current);
    if (next.success) return { ok: true, data: next.data, dropped };
    issues = next.error.issues;
  }
  return { ok: false };
}
