import { REVIEW } from '@idx/protocol/config-review';
import type { FileDiff, FileStatus, ReviewComment } from '../host/rpc';
import { type DiffLine, type Hunk, toSplitRows } from '../panel/diff';
import { HASH, VIEW } from './config';

/** One hunk of a parsed file, with the hash the host checks a revert or an accept against. */
export interface HunkModel extends Hunk { index: number; hash: string; add: number; del: number }
export type FileKind = 'text' | 'binary' | 'too_large';
export interface FileModel {
  file: FileDiff; path: string; hunks: HunkModel[]; status: FileStatus; kind: FileKind; generated: boolean;
  /** Changed lines (+ and −) across all hunks, for the "over 5,000 lines" rule. */
  changed: number; total: number;
}

const cheapHash = (s: string): string => {
  let h: number = HASH.seed;
  for (let i = 0; i < s.length; i++) h = (Math.imul(h, HASH.mul) ^ s.charCodeAt(i)) >>> 0;
  return h.toString(HASH.radix);
};

/** Does `path` match one entry of `REVIEW.generated` (a name, `*.ext`, or `dir/`)? */
export function isGeneratedPath(path: string): boolean {
  const name = path.slice(path.lastIndexOf('/') + 1);
  return REVIEW.generated.some((g) => {
    if (g.endsWith('/')) return path.startsWith(g) || path.includes(`/${g}`);
    if (g.startsWith('*')) return name.endsWith(g.slice(1));
    return name === g;
  });
}

export function statusOf(file: FileDiff, hunks: readonly Hunk[]): FileStatus {
  if (file.status) return file.status;
  if (file.oldPath) return 'renamed';
  const first = hunks[0]?.header ?? '';
  if (/^@@ -0,0 /.test(first)) return 'added';
  if (/^@@ -\d+(?:,\d+)? \+0,0 @@/.test(first)) return 'deleted';
  return 'modified';
}

export function buildModel(file: FileDiff, path: string, hunks: Hunk[]): FileModel {
  const kind: FileKind = file.kind === 'binary' || file.kind === 'too_large' ? file.kind : 'text';
  const models: HunkModel[] = hunks.map((h, index) => ({
    ...h, index, hash: file.hunkHashes?.[index] ?? cheapHash(`${h.header}\n${h.lines.map((l) => `${l.kind}${l.text}`).join('\n')}`),
    add: h.lines.filter((l) => l.kind === 'add').length, del: h.lines.filter((l) => l.kind === 'del').length,
  }));
  return {
    file, path, hunks: models, status: statusOf(file, hunks), kind, generated: file.generated === true || isGeneratedPath(path),
    changed: file.add + file.del, total: models.reduce((n, h) => n + h.lines.length, 0),
  };
}

export type Side = 'old' | 'new';
/** A line a comment is being written on (a range when `endLine` > `line`). */
export interface DraftTarget { path: string; side: Side; line: number; endLine: number; lineText: string[] }

export type Row =
  | { t: 'gap'; key: string; h: number }
  | { t: 'file'; key: string; h: number; fm: FileModel; collapsed: boolean }
  | { t: 'hunk'; key: string; h: number; fm: FileModel; hunk: HunkModel; accepted: boolean; reverted: boolean }
  | { t: 'line'; key: string; h: number; fm: FileModel; hunk: HunkModel; line: DiffLine; pins: ReviewComment[] }
  | { t: 'split'; key: string; h: number; fm: FileModel; hunk: HunkModel; left: DiffLine | null; right: DiffLine | null; pinsL: ReviewComment[]; pinsR: ReviewComment[] }
  | { t: 'fold'; key: string; h: number; id: string; count: number }
  | { t: 'note'; key: string; h: number; fm: FileModel; kind: 'binary' | 'large' | 'generated' | 'showall' | 'empty'; text: string }
  | { t: 'thread'; key: string; h: number; fm: FileModel; comment: ReviewComment }
  | { t: 'draft'; key: string; h: number; fm: FileModel; target: DraftTarget };
export type RowKind = Row['t'];

export interface FlattenOpts {
  mode: 'unified' | 'split'; wrap: boolean; cols: number;
  collapsed: ReadonlySet<string>; folds: ReadonlySet<string>; showAll: ReadonlySet<string>; showGenerated: ReadonlySet<string>;
  accepted: (path: string, hash: string) => boolean;
  /** `path#hash` of hunks reverted in this view. */
  reverted: ReadonlySet<string>;
  comments: readonly ReviewComment[]; expandedPins: ReadonlySet<string>; showResolved: boolean;
  draft: DraftTarget | null; draftLines: number;
}
export interface Flat { rows: Row[]; offsets: number[]; total: number; fileRow: Map<string, number>; maxChars: number }

export const revertKeyOf = (path: string, hash: string): string => `${path}#${hash}`;
/** The one change of a file that has only one, which has no row of its own: its file row stands for it. */
export const onlyHunk = (fm: FileModel): HunkModel | undefined => (fm.hunks.length === 1 ? fm.hunks[0] : undefined);
const anchor = (path: string, side: Side, line: number): string => `${path}\0${side}\0${line}`;
export const draftHeight = (lines: number): number => VIEW.draft.chromePx + Math.min(VIEW.draft.maxLines, Math.max(VIEW.draft.minLines, lines)) * VIEW.draft.linePx;
const isSent = (c: ReviewComment): boolean => c.state !== 'draft';

/** The side and number a comment on this row is made on: a removed line is read on the old side, every other line on the new one. */
export const lineAnchor = (l: DiffLine): { side: Side; line: number } | null => {
  const line = l.kind === 'del' ? l.oldNo : l.newNo;
  return line === null ? null : { side: l.kind === 'del' ? 'old' : 'new', line };
};

/** Every row of every file, in order, with its height. Pure; called again only when its inputs change (not on a keystroke). */
export function flatten(models: readonly FileModel[], o: FlattenOpts): Flat {
  const rows: Row[] = [];
  const fileRow = new Map<string, number>();
  let maxChars = 0;
  const byAnchor = new Map<string, ReviewComment[]>();
  for (const c of o.comments) {
    if (c.state === 'resolved' && !o.showResolved) continue;
    const k = anchor(c.path, c.side, c.endLine);
    const list = byAnchor.get(k);
    if (list) list.push(c); else byAnchor.set(k, [c]);
  }
  const lineH = (text: string): number => (o.wrap ? Math.max(1, Math.ceil((text.length + 1) / o.cols)) * VIEW.rowPx.line : VIEW.rowPx.line);
  const afterLine = (fm: FileModel, side: Side, no: number | null, key: string): void => {
    if (no === null) return;
    for (const c of byAnchor.get(anchor(fm.path, side, no)) ?? []) {
      if (c.state === 'draft' || o.expandedPins.has(c.id)) rows.push({ t: 'thread', key: `${key}:c:${c.id}`, h: VIEW.rowPx.thread, fm, comment: c });
    }
    const d = o.draft;
    if (d && d.path === fm.path && d.side === side && d.endLine === no) rows.push({ t: 'draft', key: `${key}:draft`, h: draftHeight(o.draftLines), fm, target: d });
  };
  const pinsFor = (fm: FileModel, side: Side, no: number | null): ReviewComment[] => (no === null ? [] : byAnchor.get(anchor(fm.path, side, no)) ?? []);

  for (const fm of models) {
    const collapsed = o.collapsed.has(fm.path);
    if (rows.length > 0) rows.push({ t: 'gap', key: `g:${fm.path}`, h: VIEW.rowPx.gap });
    fileRow.set(fm.path, rows.length);
    rows.push({ t: 'file', key: `f:${fm.path}`, h: VIEW.rowPx.file, fm, collapsed });
    if (collapsed) continue;
    if (fm.kind === 'binary') { rows.push({ t: 'note', key: `n:${fm.path}`, h: VIEW.rowPx.note, fm, kind: 'binary', text: '' }); continue; }
    if (fm.kind === 'too_large') { rows.push({ t: 'note', key: `n:${fm.path}`, h: VIEW.rowPx.note, fm, kind: 'large', text: '' }); continue; }
    if (fm.generated && !o.showGenerated.has(fm.path)) {
      rows.push({ t: 'note', key: `n:${fm.path}`, h: VIEW.rowPx.note, fm, kind: 'generated', text: REVIEW.copy.generatedRow(fm.file.add, fm.file.del) });
      continue;
    }
    if (fm.hunks.length === 0) { rows.push({ t: 'note', key: `n:${fm.path}`, h: VIEW.rowPx.note, fm, kind: 'empty', text: 'No line changes' }); continue; }
    let budget = fm.changed > REVIEW.maxLinesShown && !o.showAll.has(fm.path) ? REVIEW.firstLinesShown : Number.POSITIVE_INFINITY;
    for (const hunk of fm.hunks) {
      if (budget <= 0) break;
      const accepted = o.accepted(fm.path, hunk.hash);
      const reverted = o.reverted.has(revertKeyOf(fm.path, hunk.hash));
      const hk = `${fm.path}:${hunk.hash}`;
      // ticket 2034: one change is the whole file, and the file header already has its Accept and Undo: no strip of its own.
      if (fm.hunks.length > 1) rows.push({ t: 'hunk', key: `h:${hk}`, h: VIEW.rowPx.hunk, fm, hunk, accepted, reverted });
      if (accepted || reverted) continue;
      // Segments: an unchanged run longer than the fold limit is one fold row (until opened); everything else is shown.
      const segs: ({ fold: string; count: number } | { lines: DiffLine[] })[] = [];
      let run: DiffLine[] = [];
      const flushRun = (): void => {
        if (run.length === 0) return;
        const id = `${hk}:${run[0]!.oldNo ?? 0}`;
        if (run.length > REVIEW.foldUnchangedOver && !o.folds.has(id)) segs.push({ fold: id, count: run.length }); else segs.push({ lines: run });
        run = [];
      };
      let block: DiffLine[] = [];
      for (const l of hunk.lines) {
        if (l.kind === 'ctx') { if (block.length) { segs.push({ lines: block }); block = []; } run.push(l); }
        else { flushRun(); block.push(l); }
      }
      flushRun();
      if (block.length) segs.push({ lines: block });
      for (const seg of segs) {
        if ('fold' in seg) { rows.push({ t: 'fold', key: `x:${seg.fold}`, h: VIEW.rowPx.fold, id: seg.fold, count: seg.count }); continue; }
        if (o.mode === 'unified') {
          for (const l of seg.lines) {
            if (budget-- <= 0) break;
            const a = lineAnchor(l);
            const key = `l:${hk}:${l.oldNo ?? ''}:${l.newNo ?? ''}`;
            maxChars = Math.max(maxChars, l.text.length + 1);
            rows.push({ t: 'line', key, h: lineH(l.text), fm, hunk, line: l, pins: a ? pinsFor(fm, a.side, a.line) : [] });
            if (a) afterLine(fm, a.side, a.line, key);
          }
        } else {
          for (const r of toSplitRows({ header: hunk.header, lines: seg.lines })) {
            if (budget-- <= 0) break;
            const key = `s:${hk}:${r.left?.oldNo ?? ''}:${r.right?.newNo ?? ''}`;
            const l = r.left; const rt = r.right;
            const lNo = l ? (l.kind === 'del' ? l.oldNo : null) : null;
            const rNo = rt ? rt.newNo : null;
            maxChars = Math.max(maxChars, (l?.text.length ?? 0) + 1, (rt?.text.length ?? 0) + 1);
            rows.push({ t: 'split', key, h: Math.max(lineH(l?.text ?? ''), lineH(rt?.text ?? '')), fm, hunk, left: l, right: rt, pinsL: pinsFor(fm, 'old', lNo), pinsR: pinsFor(fm, 'new', rNo) });
            afterLine(fm, 'old', lNo, `${key}:o`);
            afterLine(fm, 'new', rNo, `${key}:n`);
          }
        }
      }
    }
    if (fm.changed > REVIEW.maxLinesShown && !o.showAll.has(fm.path)) {
      rows.push({ t: 'note', key: `n:${fm.path}`, h: VIEW.rowPx.note, fm, kind: 'showall', text: REVIEW.copy.showAllLines(fm.total) });
    }
  }
  const offsets: number[] = new Array<number>(rows.length + 1);
  let y = 0;
  for (let i = 0; i < rows.length; i++) { offsets[i] = y; y += rows[i]!.h; }
  offsets[rows.length] = y;
  return { rows, offsets, total: y, fileRow, maxChars };
}

/** The index of the row at `y` (binary search over the offsets). */
export function rowAt(offsets: readonly number[], y: number): number {
  let lo = 0;
  let hi = offsets.length - 2;
  if (hi < 0) return 0;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (offsets[mid]! <= y) lo = mid; else hi = mid - 1;
  }
  return lo;
}
