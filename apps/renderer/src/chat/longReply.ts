import { LONG_REPLY } from '#config';

export interface LongReplySplit { head: string; rest: string; /** Non-blank source lines in `rest`. */ restLines: number }

const FENCE = /^\s*(```|~~~)/;
const HEADING = /^\s{0,3}#{1,6}\s/;
const TABLE_ROW = /^\s*\|.*\|\s*$/;
const nonBlank = (lines: readonly string[]): number => lines.reduce((n, l) => (l.trim() === '' ? n : n + 1), 0);

/**
 * ticket 739: where a long reply folds. A reply of more than `LONG_REPLY.foldAfterLines` non-blank lines keeps its opening block: from the
 * start to just before the next heading, or to the end of the first table, whichever comes first (a reply that opens with a heading
 * keeps that heading and what follows it). Fenced code is never cut. Null when the reply is short, has no such break, or the rest is
 * too small to be worth a fold. Pure display: `head + rest` is the text exactly as written.
 */
export function splitLongReply(markdown: string): LongReplySplit | null {
  const lines = markdown.split('\n');
  if (nonBlank(lines) <= LONG_REPLY.foldAfterLines) return null;
  let fenced = false;
  let content = 0; // non-blank, non-heading lines seen in the head so far
  let inTable = false;
  let cut = -1;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]!;
    if (FENCE.test(line)) { fenced = !fenced; if (!fenced) content += 1; continue; }
    if (fenced) { content += 1; continue; }
    if (inTable && !TABLE_ROW.test(line)) { cut = i; break; }
    if (HEADING.test(line)) {
      if (content > 0) { cut = i; break; }
      continue;
    }
    if (TABLE_ROW.test(line)) { inTable = true; content += 1; continue; }
    if (line.trim() !== '') content += 1;
  }
  if (cut <= 0) return null;
  const head = lines.slice(0, cut).join('\n').replace(/\s+$/, '');
  const rest = lines.slice(cut).join('\n').replace(/^\s*\n/, '');
  const restLines = nonBlank(rest.split('\n'));
  if (head.trim() === '' || restLines < LONG_REPLY.minRestLines) return null;
  return { head, rest, restLines };
}
