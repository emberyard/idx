import type { Message } from '../host/rpc';

export interface DiffLine { kind: 'add' | 'del' | 'ctx'; text: string; oldNo: number | null; newNo: number | null }
export interface Hunk { header: string; lines: DiffLine[] }
export interface SplitRow { left: DiffLine | null; right: DiffLine | null }

export function parsePatch(patch: string): Hunk[] {
  const hunks: Hunk[] = [];
  let cur: Hunk | null = null;
  let o = 0;
  let n = 0;
  for (const raw of patch.split('\n')) {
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
