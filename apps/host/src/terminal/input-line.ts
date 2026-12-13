/**
 * IDX-1675: does the person have a half-typed line open in a terminal? Tracked from the bytes a person's window wrote to the pty, never from
 * the screen. Enter, Ctrl-C and Ctrl-U empty the line; Backspace back to zero empties it only while every key so far was plain typing. Anything
 * that could change the line in a way we cannot count (cursor moves, history recall, word or line kills, Tab) keeps it open until Enter, Ctrl-C or
 * Ctrl-U: the answer errs towards "open", so a phone message waits rather than joining the person's line.
 */
export interface InputLine { len: number; sure: boolean }

export const emptyLine = (): InputLine => ({ len: 0, sure: true });
export const lineOpen = (l: InputLine): boolean => l.len > 0 || !l.sure;

export function trackInputLine(line: InputLine, data: string): InputLine {
  let { len, sure } = line;
  const c = Array.from(data);
  for (let i = 0; i < c.length; i++) {
    const ch = c[i]!;
    if (ch === '\x1b') {
      const n = c[i + 1];
      if (n === '[') {
        let j = i + 2;
        while (j < c.length && !/[\x40-\x7e]/.test(c[j]!)) j++;
        const body = c.slice(i + 2, j).join('');
        const final = c[j] ?? '';
        i = j;
        if (final === '~' && (body === '200' || body === '201')) continue; // bracketed-paste markers
        if (/^[?>]/.test(body) || 'IORct'.includes(final)) continue; // focus reports and the terminal's own replies
        if ('AB'.includes(final) && len === 0) len = 1; // history recall may fill the line
        if (len > 0) sure = false;
        continue;
      }
      if (n === ']') { // OSC reply: skip to BEL or ST
        let j = i + 2;
        while (j < c.length && c[j] !== '\x07' && !(c[j] === '\x1b' && c[j + 1] === '\\')) j++;
        i = c[j] === '\x07' ? j : j + 1;
        continue;
      }
      if (n !== undefined) { i++; if (len > 0) sure = false; } // Alt-key or SS3 sequence
      continue; // a lone Esc changes nothing we can count
    }
    if (ch === '\r' || ch === '\n' || ch === '\x03' || ch === '\x15') { len = 0; sure = true; continue; }
    if (ch === '\x7f' || ch === '\x08') { if (len > 0) len--; continue; }
    if (ch < ' ') { if (len > 0) sure = false; continue; }
    len++;
  }
  return { len, sure };
}
