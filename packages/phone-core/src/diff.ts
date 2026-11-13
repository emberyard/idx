import { PHONE_REMOTE } from '@idx/protocol/config';
import type { FileDiff } from '@idx/protocol/schemas';

/** IDX-922 / IDX-1166: how a phone reads a diff, shared by the web and the iPhone app (moved from the web app's Changes screen). */
const MAX = PHONE_REMOTE.results.diffLinesMax;

/** A patch cut to the lines a phone shows; `more` = how many were left for the Mac. Hunk headers stay (they say where a change is). */
export function phoneLines(patch: string, max = MAX): { lines: string[]; more: number } {
  const raw = patch.replace(/\n$/, '').split('\n');
  const hunkAt = raw.findIndex((l) => l.startsWith('@@'));
  // Git preamble (`--- a/file`) is dropped. A deleted line whose text is `-- keep me` is encoded `--- keep me` and only appears after a hunk.
  const all = raw.filter((l, i) => {
    if (hunkAt >= 0 && i >= hunkAt) return true;
    return !l.startsWith('diff --git') && !l.startsWith('index ') && !l.startsWith('--- ') && !l.startsWith('+++ ');
  });
  return { lines: all.slice(0, max), more: Math.max(0, all.length - max) };
}

/** One drawn line of a diff: the sign and code, and the line number it has in the file (the new number; a deleted line shows its old number). */
export interface DiffRow { kind: 'hunk' | 'add' | 'del' | 'ctx'; text: string; no: number | null }

/**
 * IDX-1180: numbers the lines of a patch from its hunk headers ("@@ -12,6 +14,9 @@"). A line you cannot place (no header before it, as in a
 * patch cut for a phone) carries no number rather than a wrong one.
 */
export function numberLines(lines: readonly string[]): DiffRow[] {
  let oldNo: number | null = null;
  let newNo: number | null = null;
  return lines.map((text): DiffRow => {
    if (text.startsWith('@@')) {
      const m = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(text);
      oldNo = m ? Number(m[1]) : null;
      newNo = m ? Number(m[2]) : null;
      return { kind: 'hunk', text, no: null };
    }
    if (text.startsWith('\\ No newline')) return { kind: 'ctx', text, no: null };
    if (text.startsWith('+')) { const no = newNo; if (newNo !== null) newNo++; return { kind: 'add', text, no }; }
    if (text.startsWith('-')) { const no = oldNo; if (oldNo !== null) oldNo++; return { kind: 'del', text, no }; }
    const no = newNo;
    if (newNo !== null) newNo++;
    if (oldNo !== null) oldNo++;
    return { kind: 'ctx', text, no };
  });
}

/** IDX-922: only well-formed file entries (an older or odd Mac answer is dropped, never thrown). */
export function filesFrom(got: unknown): FileDiff[] | null {
  if (!Array.isArray(got)) return null;
  return got.filter((f): f is FileDiff => !!f && typeof f === 'object' && typeof (f as FileDiff).path === 'string' && typeof (f as FileDiff).patch === 'string')
    .map((f) => ({ ...f, add: Number(f.add) || 0, del: Number(f.del) || 0 }));
}

