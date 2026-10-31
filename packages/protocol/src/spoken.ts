import { PHONE_REMOTE } from './config.js';

const S = PHONE_REMOTE.results.spoken;
const ABBREV = new Set(S.abbreviations);

/**
 * Markdown to plain sentences: code blocks, tables, headings, rules, pictures, HTML and bare links go; link text, inline code text,
 * emphasis text and list items stay (each list item is its own sentence). Pure.
 */
export function plainText(markdown: string): string {
  const noBlocks = markdown.replace(/(^|\n)\s*(```|~~~)[\s\S]*?(\n\s*\2[^\n]*|$)/g, '\n');
  const lines: string[] = [];
  for (const raw of noBlocks.split('\n')) {
    const line = raw.trim();
    if (line === '') { lines.push(''); continue; }
    if (/^#{1,6}\s/.test(line)) { lines.push(''); continue; } // a heading is a label, not a sentence
    if (/^\|/.test(line) || /^([-*_]\s*){3,}$/.test(line) || /^>\s*$/.test(line)) { lines.push(''); continue; }
    const item = /^(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    const body = (item ? item[1]! : line).replace(/^>\s?/, '');
    if (item) lines.push('', endSentence(body), ''); // a list item is a sentence of its own
    else lines.push(body);
  }
  const text = lines.join('\n')
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/<[^>]+>/g, '')
    .replace(/https?:\/\/[^\s)]+/g, 'a link')
    .replace(/`([^`]*)`/g, '$1')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\n]+)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/~~(.+?)~~/g, '$1');
  // Paragraph and list breaks end a sentence; single line breaks inside a paragraph are spaces.
  return text.split(/\n\s*\n/).map((p) => p.replace(/\s+/g, ' ').trim()).filter(Boolean).map(endSentence).join(' ');
}

/** A sentence-like piece always ends with punctuation (a list item or paragraph without it gets a full stop; a trailing colon becomes one). */
function endSentence(s: string): string {
  const t = s.trim().replace(/:$/, '.');
  return t === '' || /[.!?…]["')\]]*$/.test(t) ? t : `${t}.`;
}

/** Sentences of plain text: a ., ! or ? followed by a space (or the end), not after a known abbreviation or a single initial. */
export function sentences(text: string): string[] {
  const out: string[] = [];
  let start = 0;
  const re = /[.!?…]+["')\]]*(?=\s|$)/g;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const end = m.index + m[0].length;
    if (m[0].startsWith('.')) {
      const word = /([\p{L}.]+)$/u.exec(text.slice(start, m.index))?.[1]?.toLowerCase() ?? '';
      if (ABBREV.has(word) || /^\p{L}$/u.test(word)) continue;
    }
    const piece = text.slice(start, end).trim();
    if (piece) out.push(piece);
    start = end;
  }
  const rest = text.slice(start).trim();
  if (rest) out.push(rest);
  return out;
}

/**
 * IDX-674 P0: a spoken-length summary of a finished answer: its first sentence (and the second when the first is short), from the
 * reply's own words by rules only (no model). Code, tables, links and headings never appear. null = nothing to say.
 */
export function spokenSummary(reply: string | null | undefined): string | null {
  if (!reply) return null;
  const all = sentences(plainText(reply));
  if (all.length === 0) return null;
  let out = all[0]!;
  for (let i = 1; i < Math.min(all.length, S.maxSentences) && out.length < S.shortChars; i += 1) out = `${out} ${all[i]!}`;
  if (out.length <= S.maxChars) return out;
  const cut = out.slice(0, S.maxChars - 1);
  const space = cut.lastIndexOf(' ');
  return `${(space > S.maxChars / 2 ? cut.slice(0, space) : cut).replace(/[\s,;:.-]+$/, '')}…`;
}
