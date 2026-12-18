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
 * ticket 1758: what Copy chat reference puts on the clipboard: the Markdown link (with the title), then the bare id on its own line
 * (a person can paste either; the message box and an agent read both). Null for an id a link may not carry.
 */
export function chatReferenceText(title: string | null | undefined, id: string): string | null {
  const md = chatLinkMarkdown(title, id);
  return md ? `${md}\n${id}` : null;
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
