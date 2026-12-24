/**
 * Phone chat markdown (ticket 806). A small line parser shared by the native app and the web phone app.
 * Fences that have not closed yet stay code, so a streaming block does not flash as prose.
 */
import { chatTextParts, type ChatTextPart } from '@idx/protocol/config-chat-links';

export type Inline =
  | { t: 'text'; s: string }
  | { t: 'strong'; s: string }
  | { t: 'em'; s: string }
  | { t: 'code'; s: string }
  | { t: 'link'; s: string; href: string }
  | { t: 'url'; href: string }
  | { t: 'path'; s: string }
  /** IDX-1884: a named chat, drawn as one chip. `bare`: a lone id, a chip only for a chat the phone knows (else `raw` is shown). */
  | { t: 'chat'; id: string; label: string | null; raw: string; bare: boolean };

export interface ListItem { ordered: boolean; task: boolean | null; in: Inline[]; children: ListItem[] }

export type Block =
  | { t: 'h'; level: 1 | 2 | 3; in: Inline[] }
  | { t: 'p'; in: Inline[] }
  | { t: 'quote'; in: Inline[] }
  | { t: 'list'; items: ListItem[] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][] }
  | { t: 'code'; lang: string; text: string; open: boolean };

const FENCE = /^```[ \t]*([^\n]*)$/;
const HEAD = /^(#{1,3})[ \t]+(\S.*)$/;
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
function takeHttpUrl(rest: string): string | null {
  const scheme = /^https?:\/\//.exec(rest);
  if (!scheme) return null;
  const base = scheme[0].length;
  let i = base;
  let depth = 0;
  let end = base;
  while (i < rest.length) {
    const ch = rest[i]!;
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
  const href = rest.slice(0, end).replace(/[.,;:]+$/, '');
  return href.length > base ? href : null;
}

/** IDX-922: the inline pass alone (bold, italic, code, links, bare URLs, paths), so the web app renders the same runs as the iPhone. */
export function parseInline(src: string): Inline[] {
  return inlines(src);
}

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
  const holdsChat = (from: number, to: number): boolean => [...chats.keys()].some((k) => k >= from && k < to);
  while (i < src.length) {
    const rest = src.slice(i);
    const chat = chats.get(i);
    if (chat) { out.push({ t: 'chat', id: chat.id, label: chat.label, raw: chat.raw, bare: chat.bare }); i += chat.raw.length; continue; }
    if (src.startsWith('**', i) || src.startsWith('__', i)) {
      const mk = src.slice(i, i + 2);
      const end = src.indexOf(mk, i + 2);
      if (end > i + 2) {
        // A chip inside bold wins over the bold: its words must not show as a raw link.
        if (holdsChat(i + 2, end)) out.push(...inlines(src.slice(i + 2, end)));
        else out.push({ t: 'strong', s: src.slice(i + 2, end) });
        i = end + 2;
        continue;
      }
    }
    if (src[i] === '*' && src[i + 1] !== '*' && src[i + 1] !== ' ') {
      const end = src.indexOf('*', i + 1);
      if (end > i + 1 && !src.slice(i + 1, end).includes('*')) {
        if (holdsChat(i + 1, end)) out.push(...inlines(src.slice(i + 1, end)));
        else out.push({ t: 'em', s: src.slice(i + 1, end) });
        i = end + 1;
        continue;
      }
    }
    if (src[i] === '`') {
      const end = src.indexOf('`', i + 1);
      if (end > i + 1) { out.push({ t: 'code', s: src.slice(i + 1, end) }); i = end + 1; continue; }
    }
    const link = /^\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/.exec(rest);
    if (link) { out.push({ t: 'link', s: link[1] ?? '', href: link[2] ?? '' }); i += link[0].length; continue; }
    const boundary = i === 0 || /[\s(]/.test(src[i - 1] ?? '');
    const href = boundary ? takeHttpUrl(rest) : null;
    if (href) {
      out.push({ t: 'url', href });
      i += href.length;
      continue;
    }
    const path = /^(?:\/[\w.@+-]+)+(?:\/[\w.@+-]+)*\.[\w]+|^[\w.@+-]+(?:\/[\w.@+-]+)+\.[\w]+/.exec(rest);
    if (boundary && path) { out.push({ t: 'path', s: path[0] }); i += path[0].length; continue; }
    pushText(src[i] ?? '');
    i += 1;
  }
  return out.length > 0 ? out : [{ t: 'text', s: '' }];
}

interface Seg { kind: 'prose' | 'code'; text: string; lang: string; open: boolean }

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
    const fence = FENCE.exec(lines[i] ?? '');
    if (fence && (lines[i] ?? '').trimStart() === (lines[i] ?? '').trim()) {
      flush();
      const lang = (fence[1] ?? '').trim();
      const body: string[] = [];
      i += 1;
      let open = true;
      while (i < lines.length) {
        if (FENCE.exec(lines[i] ?? '') && (lines[i] ?? '').trim() === '```') { open = false; i += 1; break; }
        body.push(lines[i] ?? '');
        i += 1;
      }
      out.push({ kind: 'code', text: body.join('\n').replace(/\n$/, ''), lang, open });
      continue;
    }
    prose.push(lines[i] ?? '');
    i += 1;
  }
  flush();
  return out;
}

function listAt(line: string): { indent: number; ordered: boolean; task: boolean | null; text: string } | null {
  const m = LIST.exec(line);
  if (!m) return null;
  const ordered = /^\d/.test(m[2] ?? '');
  const body = m[3] ?? '';
  const task = TASK.exec(body);
  return { indent: (m[1] ?? '').replace(/\t/g, '  ').length, ordered, task: task ? task[1] !== ' ' : null, text: task ? (task[2] ?? '') : body };
}

function takeList(lines: string[], start: number, minIndent: number): { items: ListItem[]; next: number } | null {
  const first = listAt(lines[start] ?? '');
  if (!first || first.indent < minIndent) return null;
  const base = first.indent;
  const items: ListItem[] = [];
  let i = start;
  while (i < lines.length) {
    if ((lines[i] ?? '').trim() === '') break;
    const row = listAt(lines[i] ?? '');
    if (!row || row.indent < base) break;
    if (row.indent > base) {
      const nested = takeList(lines, i, row.indent);
      const last = items[items.length - 1];
      if (nested && last) last.children.push(...nested.items);
      i = nested ? nested.next : i + 1;
      continue;
    }
    items.push({ ordered: row.ordered, task: row.task, in: inlines(row.text), children: [] });
    i += 1;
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
      out.push({ t: 'h', level: (head[1] ?? '#').length as 1 | 2 | 3, in: inlines(head[2] ?? '') });
      i += 1;
      continue;
    }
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
    if (list && listAt(line)?.indent === 0) {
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
