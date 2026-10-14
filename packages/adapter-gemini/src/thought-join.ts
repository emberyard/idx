/**
 * Gemini streams thoughts as chunks that each open with a "subject" heading (`**Subject**`), and the chunks carry no
 * separator, so a plain concat reads "...general summary.**Assessing Core Competencies**" (IDX-154). Returns the text
 * to put between `prev` and `chunk`: a paragraph break in front of a chunk that starts with a heading.
 * A chunk starting with `**` that closes a bold span opened in `prev` (a token-level stream) is left alone.
 */
export function thoughtSeparator(prev: string, chunk: string): string {
  if (prev === '' || !chunk.startsWith('**')) return '';
  if (prev.endsWith('\n\n')) return '';
  const marks = (prev.match(/\*\*/g) ?? []).length;
  if (marks % 2 === 1) return ''; // inside a bold span: this chunk is its tail
  return prev.endsWith('\n') ? '\n' : '\n\n';
}
