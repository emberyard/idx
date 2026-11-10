import { createHash } from 'node:crypto';
import { REVIEW } from '@idx/protocol/config-review';
import type { FileDiff } from '@idx/protocol/schemas';

/**
 * IDX-1166 lane B: hunk identity and file facts shared by every scope of the Changes view.
 * A hunk's hash is the sha1 of its own text (header line included), so a diff that changed between the owner's view and
 * his press never matches and is refused instead of applied to the wrong lines.
 */

/** Prefix of hashes computed over a whitespace-hidden diff: they can never equal a real hunk's, so no revert runs on one. */
export const WS_SALT = 'ws:';

/** Each hunk of a unified patch as text (from its `@@` line to its last line, no trailing newline). */
export function splitHunks(patch: string): string[] {
  const hunks: string[][] = [];
  let at: string[] | null = null;
  for (const line of patch.split('\n')) {
    if (line.startsWith('@@ ')) { at = [line]; hunks.push(at); continue; }
    if (at !== null) at.push(line);
  }
  return hunks.map((h) => {
    const lines = [...h];
    while (lines.length > 1 && lines[lines.length - 1] === '') lines.pop();
    return lines.join('\n');
  });
}

export function hunkHash(text: string, whitespaceHidden = false): string {
  return (whitespaceHidden ? WS_SALT : '') + createHash('sha1').update(text).digest('hex');
}

export function hunkHashes(patch: string, whitespaceHidden = false): string[] {
  return splitHunks(patch).map((h) => hunkHash(h, whitespaceHidden));
}

/** New-side line range a hunk covers (header `+a,b`), as the note tells the agent. */
export function hunkLines(hunkText: string): { from: number; to: number } {
  const m = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(hunkText);
  if (!m) return { from: 1, to: 1 };
  const from = Number(m[1]);
  const len = m[2] === undefined ? 1 : Number(m[2]);
  return { from, to: Math.max(from, from + len - 1) };
}

/** `REVIEW.generated`: a bare name matches a file of that name anywhere, `*.x` a suffix, `dir/` any directory of that name. */
export function isGenerated(path: string): boolean {
  const segs = path.split('/');
  const base = segs[segs.length - 1] ?? path;
  return REVIEW.generated.some((g) => {
    if (g.endsWith('/')) return segs.slice(0, -1).includes(g.slice(0, -1));
    if (g.startsWith('*')) return base.endsWith(g.slice(1));
    return base === g;
  });
}

/** Adds the facts every scope shares to a diff row: hunk hashes, the generated flag. `status` and `oldPath` are the caller's. */
export function describe(file: FileDiff, opts: { whitespaceHidden?: boolean } = {}): FileDiff {
  const out: FileDiff = { ...file };
  if (file.patch !== '' && file.kind !== 'binary' && file.kind !== 'too_large') out.hunkHashes = hunkHashes(file.patch, opts.whitespaceHidden === true);
  if (isGenerated(file.path)) out.generated = true;
  return out;
}
