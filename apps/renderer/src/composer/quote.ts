/** ticket 1879: `quoted` as a Markdown quote above the line the caret is on; what was typed stays, the caret stays at its place in its line. */
export function insertQuote(quoted: string, value: string, caret: number): { text: string; caret: number } {
  const lines = quoted.replace(/\r\n?/g, '\n').replace(/^\s*\n|\n\s*$/g, '').split('\n');
  const quote = lines.map((l) => (l.trim() ? `> ${l.trimEnd()}` : '>')).join('\n');
  const lineStart = caret <= 0 ? 0 : value.lastIndexOf('\n', caret - 1) + 1;
  const before = value.slice(0, lineStart);
  // A blank line on both sides, so the quote neither joins the paragraph above nor swallows the one below.
  const block = `${before && !before.endsWith('\n\n') ? '\n' : ''}${quote}\n\n`;
  return { text: before + block + value.slice(lineStart), caret: before.length + block.length + (Math.max(caret, 0) - lineStart) };
}
