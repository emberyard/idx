import { LONG_REPLY } from '#config';

export interface LongReplySplit {
  head: string;
  rest: string;
  /** Non-blank source lines in `rest`. */
  restLines: number;
  /** ticket 940: the headings inside `rest`, as plain words, so the folded row says what it holds. */
  sections: string[];
}

/** ticket 940: `full` (Settings ▸ Show long answers in full, the default) folds only a very large answer; `compact` is the old opening-block fold. */
export type LongReplyMode = 'full' | 'compact';

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s{0,3}#{1,6}\s/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const nonBlank = (lines: readonly string[]): number => lines.reduce((n, l) => (l.trim() === '' ? n : n + 1), 0);

/** The heading lines of some markdown (outside code), as plain words: `## **Part 2**: costs` reads "Part 2: costs". */
export function headingsOf(markdown: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of markdown.split('\n')) {
    if (FENCE.test(line)) { fenced = !fenced; continue; }
    if (fenced || !HEADING.test(line)) continue;
    const words = line.replace(HEADING, '').replace(/\s#+\s*$/, '').replace(/[*_`~]/g, '').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').trim();
    if (words) out.push(words);
  }
  return out;
}

function result(lines: readonly string[], cut: number): LongReplySplit | null {
  if (cut <= 0) return null;
  const head = lines.slice(0, cut).join('\n').replace(/\s+$/, '');
  const rest = lines.slice(cut).join('\n').replace(/^\s*\n/, '');
  const restLines = nonBlank(rest.split('\n'));
  if (head.trim() === '' || restLines < LONG_REPLY.minRestLines) return null;
  return { head, rest, restLines, sections: headingsOf(rest) };
}

/**
 * ticket 739: the compact fold. A reply of more than `LONG_REPLY.foldAfterLines` non-blank lines keeps its opening block: from the
 * start to just before the next heading, or to the end of the first table, whichever comes first (a reply that opens with a heading
 * keeps that heading and what follows it). Fenced code is never cut.
 */
function splitCompact(lines: readonly string[]): number {
  let fenced = false;
  let content = 0; // non-blank, non-heading lines seen in the head so far
  let inTable = false;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) { fenced = !fenced; if (!fenced) content += 1; continue; }
    if (fenced) { content += 1; continue; }
    if (inTable && !TABLE_ROW.test(line)) return i;
    if (HEADING.test(line)) {
      if (content > 0) return i;
      continue;
    }
    if (TABLE_ROW.test(line)) { inTable = true; content += 1; continue; }
    if (line.trim() !== '') content += 1;
  }
  return -1;
}

/**
 * ticket 940: the fold of a very large answer. It shows at least `LONG_REPLY.hugeHeadLines` non-blank lines and cuts at the next block
 * boundary after them: a heading, or a blank line outside code and tables. Code and tables are never cut in two.
 */
function splitHuge(lines: readonly string[]): number {
  let fenced = false;
  let seen = 0;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) { fenced = !fenced; seen += 1; continue; }
    if (fenced) { seen += 1; continue; }
    const enough = seen >= LONG_REPLY.hugeHeadLines;
    if (enough && HEADING.test(line)) return i;
    if (enough && line.trim() === '' && !TABLE_ROW.test(lines[i + 1] ?? '')) return i;
    if (line.trim() !== '') seen += 1;
  }
  return -1;
}

/**
 * Where a long reply folds, or null when it shows in full. Pure display: `head + rest` is the text exactly as written, and Copy answer
 * keeps all of it. `full` (the default) folds only past `LONG_REPLY.hugeAfterLines`; `compact` past `LONG_REPLY.foldAfterLines`.
 */
export function splitLongReply(markdown: string, mode: LongReplyMode = 'full'): LongReplySplit | null {
  const lines = markdown.split('\n');
  const total = nonBlank(lines);
  if (mode === 'full') return total > LONG_REPLY.hugeAfterLines ? result(lines, splitHuge(lines)) : null;
  return total > LONG_REPLY.foldAfterLines ? result(lines, splitCompact(lines)) : null;
}
