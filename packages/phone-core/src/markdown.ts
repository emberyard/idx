/**
 * Phone chat markdown (ticket 806). A small line parser shared by the native app and the web phone app.
 * Fences that have not closed yet stay code, so a streaming block does not flash as prose.
 */
import { chatTextParts, type ChatTextPart } from '@idx/protocol/config-chat-links';

export type Inline =
  | { t: 'text'; s: string }
  /** `in`: the runs inside, only when there is something to draw there (code or a link inside bold). `s` stays the raw words. */
  | { t: 'strong'; s: string; in?: Inline[] }
  | { t: 'em'; s: string; in?: Inline[] }
  | { t: 'code'; s: string }
  | { t: 'link'; s: string; href: string }
  | { t: 'url'; href: string }
  | { t: 'path'; s: string }
  /** IDX-1884: a named chat, drawn as one chip. `bare`: a lone id, a chip only for a chat the phone knows (else `raw` is shown). */
  | { t: 'chat'; id: string; label: string | null; raw: string; bare: boolean };

export interface ListItem { ordered: boolean; task: boolean | null; in: Inline[]; children: ListItem[]; /** The number the writer gave a numbered item, so a list with a blank line between its items does not start at 1 each time. */ n?: number }

export type Block =
  | { t: 'h'; level: 1 | 2 | 3; in: Inline[] }
  | { t: 'p'; in: Inline[] }
  | { t: 'quote'; in: Inline[] }
  | { t: 'list'; items: ListItem[] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'code'; lang: string; text: string; open: boolean }
  | { t: 'rule' };

/** A code fence, also one indented under a list item. */
const FENCE = /^([ \t]*)```[ \t]*([^\n`]*)$/;
const HEAD = /^(#{1,6})[ \t]+(\S.*)$/;
/** A line of only dashes, stars or underscores: a divider. */
const RULE = /^ {0,3}(?:-[ \t]*){3,}$|^ {0,3}(?:\*[ \t]*){3,}$|^ {0,3}(?:_[ \t]*){3,}$/;
const QUOTE = /^>[ \t]?(.*)$/;
const LIST = /^([ \t]*)([-+*]|\d+[.)])[ \t]+(.*)$/;
const TASK = /^\[([ xX])\][ \t]+(.*)$/;

/** A table row is a line of cells between pipes. A separator is only dashes. */
export function tableCells(line: string): string[] | null {
  const t = line.trim();
  if (!t.startsWith('|') || !t.endsWith('|') || !t.slice(1, -1).includes('|')) return null;
  return t.slice(1, -1).split('|').map((c) => c.trim());
}
const isSep = (line: string): boolean => /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)+\|?\s*$/.test(line.trim());

/**
 * A bare http(s) URL, or null. Parentheses that open and close inside the URL stay (a Wikipedia title).
 * A `)` that does not close one of those, and a trailing `.,;:`, stay outside the link. `javascript:` is not a URL.
 */
function takeHttpUrl(src: string, from: number): string | null {
  const base = src.startsWith('https://', from) ? from + 8 : src.startsWith('http://', from) ? from + 7 : -1;
  if (base < 0) return null;
  let i = base;
  let depth = 0;
  let end = base;
  while (i < src.length) {
    const ch = src[i]!;
    if (ch === '(') { depth += 1; i += 1; continue; }
    if (ch === ')') {
      if (depth === 0) break;
      depth -= 1;
      i += 1;
      if (depth === 0) end = i;
      continue;
    }
    if (ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r' || ch === '<' || ch === '>' || ch === ']') break;
    i += 1;
    if (depth === 0) end = i;
  }
  if (end <= base) return null;
  const href = src.slice(from, end).replace(/[.,;:]+$/, '');
  return href.length > base - from ? href : null;
}

/** IDX-922: the inline pass alone (bold, italic, code, links, bare URLs, paths), so the web app renders the same runs as the iPhone. */
export function parseInline(src: string): Inline[] {
  return inlines(src);
}

/** Sticky: each is tried at one index of the whole text, so the rest of the text is never copied (ticket 1899: it was, once per character). */
const LINK_AT = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/y;
const PATH_AT = /(?:\/[\w.@+-]+)+\.\w+|[\w.@+-]+(?:\/[\w.@+-]+)+\.\w+/y;
/** Ticket 1955: backticks around nothing but a path (with or without a line number): a path, tappable like a plain one. */
const WHOLE_PATH = new RegExp(`^(?:${PATH_AT.source})(?::\\d+)*$`);
const matchAt = (re: RegExp, src: string, at: number): RegExpExecArray | null => { re.lastIndex = at; return re.exec(src); };
/** Only these can start a run in the middle of a word; a link, a URL or a path starts after a space or an opening bracket. */
const opens = (ch: string): boolean => ch === '*' || ch === '_' || ch === '`' || ch === '[';
const breaks = (ch: string): boolean => ch === ' ' || ch === '\n' || ch === '\t' || ch === '\r' || ch === '(' || ch === '\u00a0';
/** Words that hold runs of their own (code or a link inside bold). */
const nested = (s: string): { in?: Inline[] } => (s.includes('`') || s.includes('](') ? { in: inlines(s) } : {});

function inlines(src: string): Inline[] {
  const out: Inline[] = [];
  let i = 0;
  const pushText = (s: string) => {
    if (!s) return;
    const last = out[out.length - 1];
    if (last?.t === 'text') last.s += s;
    else out.push({ t: 'text', s });
  };
  // IDX-1884: where each named chat starts, found once for the whole run.
  const chats = new Map<number, Extract<ChatTextPart, { kind: 'chat' }>>();
  let at = 0;
  for (const p of chatTextParts(src, () => true)) {
    if (p.kind === 'chat') chats.set(at, p);
    at += p.raw.length;
  }
  const holdsChat = (from: number, to: number): boolean => { for (const k of chats.keys()) if (k >= from && k < to) return true; return false; };
  while (i < src.length) {
    const chat = chats.get(i);
    if (chat) { out.push({ t: 'chat', id: chat.id, label: chat.label, raw: chat.raw, bare: chat.bare }); i += chat.raw.length; continue; }
    if (src.startsWith('**', i) || src.startsWith('__', i)) {
      const mk = src.slice(i, i + 2);
      const end = src.indexOf(mk, i + 2);
      if (end > i + 2) {
        const inner = src.slice(i + 2, end);
        // A chip inside bold wins over the bold: its words must not show as a raw link.
        if (holdsChat(i + 2, end)) out.push(...inlines(inner));
        else out.push({ t: 'strong', s: inner, ...nested(inner) });
        i = end + 2;
        continue;
      }
    }
    if (src[i] === '*' && src[i + 1] !== '*' && src[i + 1] !== ' ') {
      const end = src.indexOf('*', i + 1);
      if (end > i + 1) {
        const inner = src.slice(i + 1, end);
        if (holdsChat(i + 1, end)) out.push(...inlines(inner));
        else out.push({ t: 'em', s: inner, ...nested(inner) });
        i = end + 1;
        continue;
      }
    }
    if (src[i] === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) { const s = src.slice(i + 1, end); out.push({ t: WHOLE_PATH.test(s) ? 'path' : 'code', s }); i = end + 1; continue; }
    }
    if (src[i] === '[') {
      const link = matchAt(LINK_AT, src, i);
      if (link) { out.push({ t: 'link', s: link[1] ?? '', href: link[2] ?? '' }); i += link[0].length; continue; }
    }
    if (i === 0 || breaks(src[i - 1]!)) {
      const href = takeHttpUrl(src, i);
      if (href) { out.push({ t: 'url', href }); i += href.length; continue; }
      const path = matchAt(PATH_AT, src, i);
      if (path) { out.push({ t: 'path', s: path[0] }); i += path[0].length; continue; }
    }
    // Plain words: on to the next place a run could start.
    let next = i + 1;
    while (next < src.length && !opens(src[next]!) && !breaks(src[next - 1]!) && !chats.has(next)) next += 1;
    pushText(src.slice(i, next));
    i = next;
  }
  return out.length > 0 ? out : [{ t: 'text', s: '' }];
}

interface Seg { kind: 'prose' | 'code'; text: string; lang: string; open: boolean }

/** The language and the indent of a line that opens a code block, or null. */
function fenceAt(line: string): { lang: string; indent: number } | null {
  const m = FENCE.exec(line);
  return m && line.trimStart() === line.trim() ? { lang: (m[2] ?? '').trim(), indent: (m[1] ?? '').length } : null;
}
const closesFence = (line: string): boolean => line.trim() === '```';
/** A code line without the indent its fence had. */
const dedent = (line: string, indent: number): string => { let i = 0; while (i < indent && (line[i] === ' ' || line[i] === '\t')) i += 1; return line.slice(i); };

function segments(text: string): Seg[] {
  const lines = text.split('\n');
  const out: Seg[] = [];
  let prose: string[] = [];
  const flush = () => {
    const raw = prose.join('\n').replace(/^\n+|\n+$/g, '');
    prose = [];
    if (raw.trim()) out.push({ kind: 'prose', text: raw, lang: '', open: false });
  };
  let i = 0;
  while (i < lines.length) {
    const fence = fenceAt(lines[i] ?? '');
    if (fence) {
      flush();
      const body: string[] = [];
      i += 1;
      let open = true;
      while (i < lines.length) {
        if (closesFence(lines[i] ?? '')) { open = false; i += 1; break; }
        body.push(dedent(lines[i] ?? '', fence.indent));
        i += 1;
      }
      out.push({ kind: 'code', text: body.join('\n').replace(/\n$/, ''), lang: fence.lang, open });
      continue;
    }
    prose.push(lines[i] ?? '');
    i += 1;
  }
  flush();
  return out;
}

function listAt(line: string): { indent: number; ordered: boolean; n: number; task: boolean | null; text: string } | null {
  const m = LIST.exec(line);
  if (!m) return null;
  const ordered = /^\d/.test(m[2] ?? '');
  const body = m[3] ?? '';
  const task = TASK.exec(body);
  return { indent: (m[1] ?? '').replace(/\t/g, '  ').length, ordered, n: ordered ? Number.parseInt(m[2] ?? '1', 10) : 0, task: task ? task[1] !== ' ' : null, text: task ? (task[2] ?? '') : body };
}

const indentOf = (line: string): number => (/^[ \t]*/.exec(line)?.[0] ?? '').replace(/\t/g, '  ').length;

function takeList(lines: string[], start: number, minIndent: number): { items: ListItem[]; next: number } | null {
  const first = listAt(lines[start] ?? '');
  if (!first || first.indent < minIndent) return null;
  const base = first.indent;
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    if ((lines[i] ?? '').trim() === '') break;
    const row = RULE.test(lines[i] ?? '') ? null : listAt(lines[i] ?? '');
    if (!row || row.indent < base) break;
    if (row.indent > base) {
      const nested = takeList(lines, i, row.indent);
      const last = items[items.length - 1];
      if (nested && last) last.children.push(...nested.items);
      i = nested ? nested.next : i + 1;
      continue;
    }
    i += 1;
    // The item's own words may go on under it, indented past its mark: they belong to the item, not to a paragraph after the list.
    let text = row.text;
    while (i < lines.length && /^[ \t]{2,}\S/.test(lines[i] ?? '') && !listAt(lines[i] ?? '') && indentOf(lines[i] ?? '') > base) { text += ` ${(lines[i] ?? '').trim()}`; i += 1; }
    items.push({ ordered: row.ordered, task: row.task, in: inlines(text), children: [], ...(row.ordered ? { n: row.n } : {}) });
  }
  return items.length > 0 ? { items, next: i } : null;
}

function parseProse(text: string): Block[] {
  const lines = text.split('\n');
  const out: Block[] = [];
  let i = 0;
  const para: string[] = [];
  const flush = () => {
    const s = para.join(' ').replace(/[ \t]+/g, ' ').trim();
    para.length = 0;
    if (s) out.push({ t: 'p', in: inlines(s) });
  };
  while (i < lines.length) {
    const line = lines[i] ?? '';
    if (line.trim() === '') { flush(); i += 1; continue; }
    const head = HEAD.exec(line);
    if (head) {
      flush();
      out.push({ t: 'h', level: Math.min(3, (head[1] ?? '#').length) as 1 | 2 | 3, in: inlines(head[2] ?? '') });
      i += 1;
      continue;
    }
    if (RULE.test(line)) { flush(); out.push({ t: 'rule' }); i += 1; continue; }
    if (QUOTE.test(line)) {
      flush();
      const bits: string[] = [];
      while (i < lines.length && QUOTE.test(lines[i] ?? '')) { bits.push(QUOTE.exec(lines[i] ?? '')?.[1] ?? ''); i += 1; }
      out.push({ t: 'quote', in: inlines(bits.join(' ').trim()) });
      continue;
    }
    const cells = tableCells(line);
    const next = lines[i + 1] ?? '';
    if (cells && isSep(next)) {
      flush();
      const headCells = cells.map((c) => inlines(c));
      i += 2;
      const rows: Inline[][][] = [];
      while (i < lines.length) {
        const row = tableCells(lines[i] ?? '');
        if (!row) break;
        rows.push(row.map((c) => inlines(c)));
        i += 1;
      }
      out.push({ t: 'table', head: headCells, rows });
      continue;
    }
    const list = takeList(lines, i, 0);
    if (list) {
      flush();
      out.push({ t: 'list', items: list.items });
      i = list.next;
      continue;
    }
    para.push(line.trim());
    i += 1;
  }
  flush();
  return out;
}

/** Blocks in reading order. An unclosed fence is `{ open: true }` code, not raw backticks. */
export function parseMarkdown(text: string): Block[] {
  const out: Block[] = [];
  for (const seg of segments(text)) {
    if (seg.kind === 'code') out.push({ t: 'code', lang: seg.lang, text: seg.text, open: seg.open });
    else out.push(...parseProse(seg.text));
  }
  return out;
}

/** Prose and fenced blocks, for callers that only need the split. An unclosed fence is code. */
export function splitFences(text: string): Array<{ code: boolean; text: string; lang: string; open: boolean }> {
  return segments(text).map((s) => ({ code: s.kind === 'code', text: s.kind === 'code' ? s.text : s.text.trim(), lang: s.lang, open: s.open }));
}

/** What is known about a text that is still being written: the blocks of its finished part, and where that part ends. */
export interface OpenMarkdown { text: string; blocks: Block[]; doneTo: number; done: Block[] }

/**
 * Ticket 1899: a text that grows is read once. Everything up to the last blank line outside a code block is final (no block goes on over a blank
 * line), so only what comes after it is read again. `prev` is the last answer for the same text; any other text is read from the start.
 */
export function parseGrowing(text: string, prev: OpenMarkdown | null): OpenMarkdown {
  if (prev && prev.text === text) return prev;
  const same = prev !== null && prev.doneTo > 0 && text.length >= prev.doneTo && text.startsWith(prev.text.slice(0, prev.doneTo));
  const from = same ? prev.doneTo : 0;
  let done = same ? prev.done : [];
  let cut = from;
  let at = from;
  let inCode = false;
  while (at < text.length) {
    const nl = text.indexOf('\n', at);
    if (nl < 0) break;
    const line = text.slice(at, nl);
    at = nl + 1;
    if (inCode) { if (closesFence(line)) { inCode = false; cut = at; } } else if (fenceAt(line)) inCode = true;
    else if (line.trim() === '') cut = at;
  }
  if (cut > from) done = [...done, ...parseMarkdown(text.slice(from, cut))];
  return { text, doneTo: cut, done, blocks: cut < text.length ? [...done, ...parseMarkdown(text.slice(cut))] : done };
}
