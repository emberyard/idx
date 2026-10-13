/**
 * Test-only lexer for the constants lint (ticket 35): yields the numeric literal tokens of TS/TSX source with comments,
 * strings, template text and regex literals skipped. Not a full parser; tuned to this codebase's sources.
 */
export interface NumericHit { line: number; text: string }

const ID = /[\w$]/;
/** After these tokens a `/` starts a regex literal, not a division. */
const REGEX_AFTER = new Set(['', '(', ',', '=', ':', '[', '!', '&', '|', '?', '{', '}', ';', '+', '-', '*', '%', '<', '>', '~', '^', 'return', 'typeof', 'case', 'of', 'in', '=>']);

export function numericLiterals(src: string): NumericHit[] {
  const hits: NumericHit[] = [];
  let i = 0;
  let line = 1;
  let prev = '';
  /** Template literal nesting: brace depth at which each open `${` returns to template text. */
  const templates: number[] = [];
  let depth = 0;
  const advance = (to: number) => { for (; i < to; i++) if (src[i] === '\n') line++; };
  const skipString = (q: string) => {
    let j = i + 1;
    while (j < src.length && src[j] !== q) j += src[j] === '\\' ? 2 : 1;
    advance(j + 1);
  };
  /** Template text from i (just after ` or }) to the next `${` (push) or closing ` (done). */
  const skipTemplateText = () => {
    let j = i;
    while (j < src.length) {
      if (src[j] === '\\') { j += 2; continue; }
      if (src[j] === '`') { advance(j + 1); return; }
      if (src[j] === '$' && src[j + 1] === '{') { advance(j + 2); templates.push(depth); depth++; return; }
      j++;
    }
    advance(j);
  };
  while (i < src.length) {
    const c = src[i]!;
    const n = src[i + 1];
    if (c === '\n') { line++; i++; continue; }
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && n === '/') { const e = src.indexOf('\n', i); advance(e < 0 ? src.length : e); continue; }
    if (c === '/' && n === '*') { const e = src.indexOf('*/', i + 2); advance(e < 0 ? src.length : e + 2); continue; }
    if (c === '"' || c === "'") { skipString(c); prev = 'str'; continue; }
    if (c === '`') { i++; skipTemplateText(); prev = 'str'; continue; }
    if (c === '{') { depth++; i++; prev = '{'; continue; }
    if (c === '}') {
      depth--;
      i++;
      if (templates.length && templates.at(-1) === depth) { templates.pop(); skipTemplateText(); prev = 'str'; continue; }
      prev = '}';
      continue;
    }
    if (c === '/' && REGEX_AFTER.has(prev)) {
      let j = i + 1;
      let cls = false;
      while (j < src.length && src[j] !== '\n') {
        if (src[j] === '\\') { j += 2; continue; }
        if (src[j] === '[') cls = true;
        else if (src[j] === ']') cls = false;
        else if (src[j] === '/' && !cls) break;
        j++;
      }
      j++;
      while (j < src.length && /[a-z]/.test(src[j]!)) j++;
      advance(j);
      prev = 'regex';
      continue;
    }
    if (/\d/.test(c) || (c === '.' && n !== undefined && /\d/.test(n))) {
      const m = /^(?:0[xXbBoO][\da-fA-F_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?|\.\d[\d_]*(?:[eE][+-]?\d+)?)n?/.exec(src.slice(i))!;
      hits.push({ line, text: m[0] });
      advance(i + m[0].length);
      prev = 'num';
      continue;
    }
    if (ID.test(c)) {
      let j = i;
      while (j < src.length && ID.test(src[j]!)) j++;
      prev = src.slice(i, j);
      advance(j);
      continue;
    }
    const two = src.slice(i, i + 2);
    prev = two === '=>' ? '=>' : c;
    i += two === '=>' ? 2 : 1;
  }
  return hits;
}
