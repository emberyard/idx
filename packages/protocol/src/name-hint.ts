import { NAME_HINT_CHARS } from './config.js';

const segmenter: { segment(s: string): Iterable<{ segment: string }> } | null =
  typeof Intl !== 'undefined' && 'Segmenter' in Intl ? new (Intl as unknown as { Segmenter: new (l?: string, o?: { granularity: 'grapheme' }) => { segment(s: string): Iterable<{ segment: string }> } }).Segmenter(undefined, { granularity: 'grapheme' }) : null;

/**
 * The part of a first message that can name a new chat's folder: the first `max` characters, cut between whole characters (an emoji,
 * a family emoji with joiners, a letter with its accent and a CJK character are never split). Only the head of a long text is read.
 */
export function nameHintOf(text: string, max: number = NAME_HINT_CHARS): string {
  const head = text.slice(0, max * 8).trim(); // a character is at most a few code units; never walk a whole 10 MB paste
  let out = '';
  let n = 0;
  const parts = segmenter ? Array.from(segmenter.segment(head), (x) => x.segment) : Array.from(head);
  for (const g of parts) {
    if (n >= max) break;
    out += g;
    n += 1;
  }
  return out.trim();
}
