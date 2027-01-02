/**
 * IDX-1497: one chat reference every surface understands. A chat link is `idx://chat/<chat id>` (the stable app's scheme; IDX
 * Nightly's `idx-nightly://` is read too), the same form the phone app already opens (apps/mobile/src/links.ts). The read tools
 * that list or find chats return it as a Markdown link the agent can paste as is; a click on it in an answer opens that chat.
 * A link names a chat and nothing else: no query, no fragment, no other host, an id of plain characters only. It may only show
 * an existing chat; it never sends, runs or changes anything.
 * Browser-safe: no node built-ins.
 */
import { PRODUCT_NAME } from './config.js';

export const CHAT_LINK = {
  /** The schemes a chat link may use (lower case). The first is the one IDX writes. */
  schemes: ['idx', 'idx-nightly'] as readonly string[],
  /** The one host a chat link has. */
  host: 'chat',
  /** Longest chat id a link may carry (the tools accept the same). */
  idMaxChars: 128,
  /** Longest link text (a title) written into a Markdown link. */
  textMaxChars: 80,
  /** IDX-1884: how long a window keeps its one look at every chat (archived ones too) before a chip may ask again. */
  lookupCacheMs: 30_000,
  /** How long the header's copy button shows its tick after a copy. */
  copiedMs: 1_500,
  copy: {
    /** Link text when the title may not be shown (the "Chat titles and text" switch is off) or is empty. */
    fallbackText: 'Open chat',
    /** A link to a chat this Mac does not have (deleted, or from another Mac). */
    missing: `This chat is not in ${PRODUCT_NAME} on this Mac.`,
    /** ticket 1816: the quiet chip in the chat header (parent + children), its menu sections and its hover text. */
    chip: (n: number) => `${n} linked`,
    chipTooltip: (n: number) => (n === 1 ? 'This chat is linked to 1 other chat' : `This chat is linked to ${n} other chats`),
    menuLabel: 'Linked chats',
    cameFrom: 'Came from',
    continuedInHeading: 'Continued in',
    /** ticket 1816: a row's muted line: "<cli> · <age>". */
    rowMeta: (cli: string, age: string) => `${cli} \u00B7 ${age}`,
    /** ticket 1816: a continued chat whose person typed nothing yet is named after the chat it continues. */
    continuedTitle: (title: string) => `${title} (continued)`,
    /** The lookup of a chat this window does not hold failed (the host did not answer); nothing is opened. */
    lookupFailed: 'Could not look up this chat. Try again.',
    /** ticket 1758: the toast after Copy chat reference ("<what> copied"). */
    copiedWhat: 'Chat reference',
    /** ticket 1758: a hand-off names the chat it came from and how to read it. `link` is the Markdown link. */
    sourceLine: (link: string) => `Source chat: ${link}`,
    readIt: 'Read it with idx_read_chat if something is missing.',
    /** ticket 1758: the change-log line of a read that a person's own message unlocked (the chat is in another project). */
    namedRead: (title: string) => `Read the chat \u201C${title}\u201D from another project (the person named it in a message)`,
    /** ticket 1758: the chip in the message box for a chat named in the text; the remove button says what it does. */
    chipLabel: 'Chats named in this message',
    chipRemove: (title: string) => `Remove the reference to ${title}`,
    /** One sentence the read tools add to their help. */
    toolHelp: 'Each chat has "link": a Markdown link that opens that chat when the person clicks it. Paste it as is.',
  },
} as const;

const ID_RE = /^[A-Za-z0-9_-]+$/;
const HREF_RE = /^([a-z][a-z0-9+.-]*):\/\/([^/?#]*)\/([^/?#]*)\/?$/i;

/** True for a string that may be the id in a chat link. */
export const isChatLinkId = (id: string): boolean => id.length > 0 && id.length <= CHAT_LINK.idMaxChars && ID_RE.test(id);

/** The link address of one chat (`idx://chat/<id>`), or null for an id a link may not carry. */
export function chatHref(id: string): string | null {
  return isChatLinkId(id) ? `${CHAT_LINK.schemes[0]}://${CHAT_LINK.host}/${id}` : null;
}

/** Link text: one line, no Markdown brackets, clipped. */
function linkText(title: string | null | undefined): string {
  const one = (title ?? '').replace(/\s+/g, ' ').trim();
  if (!one) return CHAT_LINK.copy.fallbackText;
  const clipped = one.length > CHAT_LINK.textMaxChars ? `${one.slice(0, CHAT_LINK.textMaxChars - 1).trimEnd()}…` : one;
  return clipped.replace(/[\\[\]]/g, (c) => `\\${c}`);
}

/** `[title](idx://chat/<id>)`, or null for an id a link may not carry. A missing title reads "Open chat". */
export function chatLinkMarkdown(title: string | null | undefined, id: string): string | null {
  const href = chatHref(id);
  return href ? `[${linkText(title)}](${href})` : null;
}

/**
 * The chat id a link names, or null when the text is not exactly a chat link. Strict on purpose: one of `CHAT_LINK.schemes`,
 * host `chat`, one path segment of plain id characters, nothing else (no user, port, query, fragment or encoded characters).
 */
export function chatIdFromHref(href: string | null | undefined): string | null {
  if (typeof href !== 'string' || href.length > 200) return null;
  const m = HREF_RE.exec(href.trim());
  if (!m) return null;
  const [, scheme, host, id] = m;
  if (!CHAT_LINK.schemes.includes(scheme!.toLowerCase())) return null;
  if (host!.toLowerCase() !== CHAT_LINK.host) return null;
  return isChatLinkId(id!) ? id! : null;
}

const LINK_ANY = /\b(?:idx|idx-nightly):\/\/chat\/([A-Za-z0-9_-]{1,128})/gi;
const UUID_ANY = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/**
 * ticket 1758 / IDX-1884: what Copy chat reference puts on the clipboard: the Markdown link alone (its address holds the id, which is
 * what lets an agent read the chat). Null for an id a link may not carry.
 */
export function chatReferenceText(title: string | null | undefined, id: string): string | null {
  return chatLinkMarkdown(title, id);
}

/**
 * IDX-1884: a text cut into plain runs and the chats it names, so every surface can draw a named chat as one chip. The pieces' `raw`
 * joined back is always the text, unchanged: this only says where the chats are. Code (a fence or `inline`) is never looked into.
 * `chat` pieces: a Markdown chat link (`label` = its text), a bare `idx://chat/<id>` address, or a bare id of a chat `knows` names
 * (`bare: true`, `label: null`); a link followed by its own id (the old Copy chat reference) is one piece.
 */
export type ChatTextPart =
  | { kind: 'text'; raw: string }
  | { kind: 'chat'; raw: string; id: string; label: string | null; bare: boolean };

/** Cheap test before any work: could this text name a chat at all? */
export const mayNameAChat = (text: string): boolean => /:\/\/chat\/|[0-9a-f]{8}-[0-9a-f]{4}-/i.test(text);

const ADDRESS = '(?:idx|idx-nightly):\\/\\/chat\\/';
const ID_CHARS = '[A-Za-z0-9_-]{1,128}';
const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
/** What may not follow an id: more of a word, a path, or a file extension / host / port. */
const ID_END = '(?![A-Za-z0-9_\\-\\/]|[.:=@][A-Za-z0-9])';
const REF = new RegExp([
  // [label](address), the label may hold escapes and one level of [brackets]; a "title" after the address is allowed.
  `\\[((?:\\\\.|[^\\[\\]\\\\\\n]|\\[[^\\[\\]\\n]*\\])*)\\]\\(${ADDRESS}(${ID_CHARS})\\/?(?:[ \\t]+"[^"\\n]*")?\\)`,
  `<${ADDRESS}(${ID_CHARS})\\/?>`,
  // A bare address. A query, a fragment or a longer path makes it something else.
  `(?<![A-Za-z0-9_.+\\-\\/=])${ADDRESS}(${ID_CHARS})(?![A-Za-z0-9_-])\\/?(?![A-Za-z0-9_\\-%#\\/]|\\?\\S)`,
  // A bare id, only standing on its own (never inside a path, a URL or a longer word).
  `(?<![^\\s(\\[{"'\u201C\u2018:,;<*|])(${UUID})${ID_END}`,
].join('|'), 'gi');

/** Where the code is: fenced blocks (an open one runs to the end) and `inline` spans. */
function codeRanges(text: string): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  if (!text.includes('`') && !text.includes('~~~')) return out;
  let fence: { mark: string; at: number } | null = null;
  let para = 0;
  /** Inline spans of one paragraph: a run of N backticks closes on the next run of exactly N. */
  const spans = (from: number, to: number): void => {
    const runs = [...text.slice(from, to).matchAll(/`+/g)].map((m) => ({ at: from + m.index, n: m[0].length }));
    for (let i = 0; i < runs.length; i += 1) {
      const open = runs[i]!;
      let slashes = 0;
      while (text[open.at - 1 - slashes] === '\\') slashes += 1;
      if (slashes % 2 === 1) continue;
      const j = runs.findIndex((r, k) => k > i && r.n === open.n);
      if (j < 0) continue;
      out.push([open.at, runs[j]!.at + open.n]);
      i = j;
    }
  };
  let at = 0;
  for (const line of text.split('\n')) {
    const end = at + line.length;
    const m = /^[ \t>]*(`{3,}|~{3,})(.*)$/.exec(line);
    if (fence) {
      if (m && m[1]![0] === fence.mark[0] && m[1]!.length >= fence.mark.length && m[2]!.trim() === '') {
        out.push([fence.at, end]);
        fence = null;
        para = end + 1;
      }
    } else if (m && !(m[1]![0] === '`' && m[2]!.includes('`'))) {
      spans(para, at);
      fence = { mark: m[1]!, at };
    } else if (line.trim() === '') {
      spans(para, at);
      para = end + 1;
    }
    at = end + 1;
  }
  if (fence) out.push([fence.at, text.length]);
  else spans(para, text.length);
  return out;
}

export function chatTextParts(text: string, knows: (id: string) => boolean = () => false): ChatTextPart[] {
  if (text === '') return [];
  if (!mayNameAChat(text)) return [{ kind: 'text', raw: text }];
  const code = codeRanges(text);
  const inCode = (at: number): boolean => code.some(([from, to]) => at >= from && at < to);
  const out: ChatTextPart[] = [];
  const re = new RegExp(REF.source, REF.flags);
  let done = 0;
  for (let m = re.exec(text); m; m = re.exec(text)) {
    const [whole, rawLabel, linkId, angleId, urlId, uuid] = m;
    const id = (linkId ?? angleId ?? urlId ?? uuid)!;
    // A link is also code when its address is (a span that opens inside the label).
    const addressAt = linkId === undefined ? m.index : m.index + whole.lastIndexOf('](');
    if (inCode(m.index) || inCode(addressAt) || (uuid !== undefined && !knows(uuid))) {
      // Look again from the next character: the skipped match may hold a real reference.
      re.lastIndex = m.index + 1;
      continue;
    }
    let end = m.index + whole.length;
    if (uuid === undefined) {
      const again = new RegExp(`^(?:[ \\t]+(?:\\r?\\n[ \\t]*)?|\\r?\\n[ \\t]*)${id}${ID_END}`, 'i').exec(text.slice(end, end + id.length + 200));
      if (again) end += again[0].length;
    }
    const href = `${CHAT_LINK.schemes[0]}://${CHAT_LINK.host}/${id}`;
    const said = rawLabel?.replace(/\\([\\[\]])/g, '$1').trim();
    const label = said && said !== id && chatIdFromHref(said) === null && said !== href ? said : null;
    if (m.index > done) out.push({ kind: 'text', raw: text.slice(done, m.index) });
    out.push({ kind: 'chat', raw: text.slice(m.index, end), id, label, bare: uuid !== undefined });
    done = end;
    re.lastIndex = end;
  }
  if (done < text.length) out.push({ kind: 'text', raw: text.slice(done) });
  return out;
}

/**
 * IDX-1884: the same text for a place that cannot hold a chip (a title, a preview, a notice, a quoted line): each named chat is its
 * name (`nameOf`, else the link's own text), never a raw link or id. A bare id `nameOf` does not know stays text. A link a shorter
 * line cut in half (`[name](idx://chat/1a2…`) keeps its name.
 */
export function plainChatText(text: string, nameOf?: (id: string) => string | null | undefined): string {
  return plainChatSnippet(text, [], nameOf).snippet;
}

/**
 * IDX-1884: `plainChatText` for a search snippet: the marked matches ([start, length]) move with the text; a match inside a
 * reference marks its whole name. A snippet that begins in the middle of a link (`…name](idx://chat/…) id`) keeps the words.
 */
export function plainChatSnippet(snippet: string, matches: ReadonlyArray<readonly [number, number]>, nameOf?: (id: string) => string | null | undefined): { snippet: string; matches: Array<[number, number]> } {
  const same = { snippet, matches: matches.map(([a, n]) => [a, n] as [number, number]) };
  if (!snippet || (!mayNameAChat(snippet) && !snippet.includes('](idx'))) return same;
  let text = snippet;
  /** Cuts [from, to) out and moves the marks after it. */
  const marks = same.matches;
  const drop = (from: number, to: number): void => {
    text = text.slice(0, from) + text.slice(to);
    const at = (x: number): number => (x <= from ? x : x >= to ? x - (to - from) : from);
    for (const m of marks) { const end = at(m[0] + m[1]); m[0] = at(m[0]); m[1] = end - m[0]; }
  };
  // A link cut in half by the end of a shorter line: its name stays. Only before the cut mark; a whole link has its ")" there.
  const tail = /\[((?:\\.|[^\[\]\\\n])*)\]\((?:idx|idx-nightly):\/\/[A-Za-z0-9_\/-]*(?=(?:\u2026|\.\.\.)$)/i.exec(text);
  if (tail) {
    drop(tail.index + 1 + tail[1]!.length, tail.index + tail[0].length);
    drop(tail.index, tail.index + 1);
  }
  // The same, cut in half at the start of a snippet: the address (and the id written after it) go.
  const head = /^((?:\u2026|\.\.\.)[^[\]\n]*)(\]\((?:idx|idx-nightly):\/\/chat\/([A-Za-z0-9_-]{1,128})\)(?:[ \t\r\n]+\3(?![A-Za-z0-9_-]))?)/i.exec(text);
  if (head) drop(head[1]!.length, head[1]!.length + head[2]!.length);
  let out = '';
  let from = 0;
  const ends: Array<[number, number]> = marks.map(() => [-1, -1]);
  for (const p of chatTextParts(text, (id) => !!nameOf?.(id))) {
    const shown = p.kind === 'text' ? p.raw : nameOf?.(p.id) || p.label || CHAT_LINK.copy.fallbackText;
    const to = from + p.raw.length;
    marks.forEach(([a, n], i) => {
      if (a >= from && a < to) ends[i]![0] = out.length + (p.kind === 'text' ? a - from : 0);
      if (a + n > from && a + n <= to) ends[i]![1] = out.length + (p.kind === 'text' ? a + n - from : shown.length);
    });
    out += shown;
    from = to;
  }
  return { snippet: out, matches: ends.filter(([a, b]) => a >= 0 && b > a).map(([a, b]) => [a, b - a]) };
}

/**
 * ticket 1758: every chat id a text names: an `idx://chat/<id>` link, or a bare id of the shape this app makes (a UUID). Order of first
 * appearance, no repeats. A word that merely looks like an id (not a UUID, not inside a link) is not one.
 */
export function chatRefsIn(text: string | null | undefined): string[] {
  if (typeof text !== 'string' || text === '') return [];
  const found: Array<{ at: number; id: string }> = [];
  for (const m of text.matchAll(LINK_ANY)) found.push({ at: m.index ?? 0, id: m[1]! });
  for (const m of text.matchAll(UUID_ANY)) found.push({ at: m.index ?? 0, id: m[0] });
  found.sort((a, b) => a.at - b.at);
  return [...new Set(found.map((f) => f.id))];
}

/** ticket 1758: the text without any mention of chat `id` (its Markdown link, bare links and bare ids); blank lines it leaves are tidied. */
export function stripChatRef(text: string, id: string): string {
  const e = id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  return text
    .replace(new RegExp(`\\[(?:\\\\.|[^\\]\\\\])*\\]\\((?:idx|idx-nightly)://chat/${e}\\)`, 'gi'), '')
    .replace(new RegExp(`(?:idx|idx-nightly)://chat/${e}\\b`, 'gi'), '')
    .replace(new RegExp(`\\b${e}\\b`, 'gi'), '')
    .replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').replace(/^\n+/, '');
}
