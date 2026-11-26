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
  /** IDX-1497: later chats named at the end of a chat (newest first); more are counted. */
  continuedMax: 3,
  /** Longest link text (a title) written into a Markdown link. */
  textMaxChars: 80,
  copy: {
    /** Link text when the title may not be shown (the "Chat titles and text" switch is off) or is empty. */
    fallbackText: 'Open chat',
    /** A link to a chat this Mac does not have (deleted, or from another Mac). */
    missing: `This chat is not in ${PRODUCT_NAME} on this Mac.`,
    /** IDX-1497: the quiet line at the top of a chat that continues an earlier one, and at the end of the earlier one. */
    continuedFrom: 'Continued from',
    continuedIn: 'Continued in',
    /** More than `continuedMax` later chats: the rest are counted. */
    continuedMore: (n: number) => `and ${n} more`,
||||||| merged common ancestors
    /** The lookup of a chat this window does not hold failed (the host did not answer); nothing is opened. */
    lookupFailed: 'Could not look up this chat. Try again.',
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
