import type { Message } from '../host/rpc';

export interface DiffLine { kind: 'add' | 'del' | 'ctx'; text: string; oldNo: number | null; newNo: number | null }
export interface Hunk { header: string; lines: DiffLine[] }
export interface SplitRow { left: DiffLine | null; right: DiffLine | null }

/** Parses a patch in slices: yields after every `chunk` lines so the caller can hand the thread back (spec section 3: never parse on a keystroke). */
export function* parsePatchSteps(patch: string, chunk: number): Generator<void, Hunk[]> {
  const hunks: Hunk[] = [];
  let cur: Hunk | null = null;
  let o = 0;
  let n = 0;
  let seen = 0;
  for (const raw of patch.split('\n')) {
    if (++seen % chunk === 0) yield;
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw);
    if (h) {
      cur = { header: raw, lines: [] };
      hunks.push(cur);
      o = Number(h[1]);
      n = Number(h[2]);
      continue;
    }
    if (!cur || raw.startsWith('\\')) continue;
    if (raw.startsWith('+')) cur.lines.push({ kind: 'add', text: raw.slice(1), oldNo: null, newNo: n++ });
    else if (raw.startsWith('-')) cur.lines.push({ kind: 'del', text: raw.slice(1), oldNo: o++, newNo: null });
    else if (raw.startsWith(' ')) cur.lines.push({ kind: 'ctx', text: raw.slice(1), oldNo: o++, newNo: n++ });
  }
  return hunks;
}

export function parsePatch(patch: string): Hunk[] {
  const it = parsePatchSteps(patch, Number.MAX_SAFE_INTEGER);
  for (;;) {
    const r = it.next();
    if (r.done) return r.value;
  }
}

export function toSplitRows(h: Hunk): SplitRow[] {
  const rows: SplitRow[] = [];
  let dels: DiffLine[] = [];
  let adds: DiffLine[] = [];
  const flush = () => {
    for (let i = 0; i < Math.max(dels.length, adds.length); i++) rows.push({ left: dels[i] ?? null, right: adds[i] ?? null });
    dels = [];
    adds = [];
  };
  for (const l of h.lines) {
    if (l.kind === 'del') { if (adds.length) flush(); dels.push(l); }
    else if (l.kind === 'add') adds.push(l);
    else { flush(); rows.push({ left: l, right: l }); }
  }
  flush();
  return rows;
}

/** Turns the host can diff (it marks their files-changed part `diff: true`). */
export function turnsWithChanges(messages: readonly Message[]): { messageId: string; files: number }[] {
  return messages.flatMap((m) =>
    m.parts.flatMap((p) => (p.type === 'files_changed' && p.diff === true ? [{ messageId: m.id, files: p.files.length }] : [])),
  );
}

/**
 * Line diff of two texts (ticket 64: an Edit's old_string → new_string in the transcript). Classic LCS table; the caller
 * keeps inputs small (RENDERER.toolDiffMaxLines). Equal lines become context, the rest −/+ in reading order.
 * Line numbers count from 1 within each text (an Edit does not say where in the file it applies).
 */
export function lineDiff(before: string, after: string): DiffLine[] {
  // A text ending in a newline has no extra empty last line (a file "a\n" is one line, as the Diff panel counts it).
  const lines = (t: string) => (t === '' ? [] : t.replace(/\n$/, '').split('\n'));
  const a = lines(before);
  const b = lines(after);
  const n = a.length;
  const m = b.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) lcs[i]![j] = a[i] === b[j] ? lcs[i + 1]![j + 1]! + 1 : Math.max(lcs[i + 1]![j]!, lcs[i]![j + 1]!);
  }
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n || j < m) {
    if (i < n && j < m && a[i] === b[j]) { out.push({ kind: 'ctx', text: a[i]!, oldNo: i + 1, newNo: j + 1 }); i++; j++; }
    else if (i < n && (j >= m || lcs[i + 1]![j]! >= lcs[i]![j + 1]!)) { out.push({ kind: 'del', text: a[i]!, oldNo: i + 1, newNo: null }); i++; }
    else { out.push({ kind: 'add', text: b[j]!, oldNo: null, newNo: j + 1 }); j++; }
  }
  return out;
}

/** Drop context further than `keep` lines from any change; a gap becomes one `…` context row. */
export function trimContext(lines: readonly DiffLine[], keep: number): DiffLine[] {
  const near = lines.map(() => false);
  lines.forEach((l, i) => {
    if (l.kind === 'ctx') return;
    for (let k = Math.max(0, i - keep); k <= Math.min(lines.length - 1, i + keep); k++) near[k] = true;
  });
  const out: DiffLine[] = [];
  let gap = false;
  lines.forEach((l, i) => {
    if (near[i]) { out.push(l); gap = false; }
    else if (!gap) { out.push({ kind: 'ctx', text: '…', oldNo: null, newNo: null }); gap = true; }
  });
  return out;
}

export const diffCounts = (lines: readonly DiffLine[]): { add: number; del: number } => ({
  add: lines.filter((l) => l.kind === 'add').length,
  del: lines.filter((l) => l.kind === 'del').length,
});
