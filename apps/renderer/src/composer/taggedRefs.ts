import { chatHref, chatLinkMarkdown, chatTextParts, mayNameAChat } from '#config';

/*
 * ticket 1884: a chat tagged in the message box shows once, as its chip. The draft keeps its link (so drafts, stash, history and send
 * all carry it, and the agent reads the link and id), moved to the end; the text box holds only the words before it.
 */

const LINK = String.raw`\[(?:\\.|[^\[\]\\\n])*\]\(idx:\/\/chat\/[A-Za-z0-9_-]{1,128}\)`;
const TAIL = new RegExp(String.raw`^(?:(${LINK}(?:\n${LINK})*)|([\s\S]*?)\n\n(${LINK}(?:\n${LINK})*))$`);

/** `shown` is what the text box holds; `tags` are the tagged chats' link lines ('' when none). */
export function splitTagged(text: string): { shown: string; tags: string } {
  const m = text.includes('](idx://chat/') ? TAIL.exec(text) : null;
  return m ? { shown: m[2] ?? '', tags: m[1] ?? m[3] ?? '' } : { shown: text, tags: '' };
}

export const joinTagged = (shown: string, tags: string): string => (!tags ? shown : shown ? `${shown}\n\n${tags}` : tags);

/** Every chat named anywhere in the draft becomes one link line at its end; the words stay where they are. */
export function tagChats(text: string, titleOf: (id: string) => string | undefined): string {
  if (!mayNameAChat(text)) return text;
  const before = splitTagged(text);
  const tags = new Map<string, string>();
  const take = (part: string): string => {
    let out = '';
    let cut = false;
    for (const p of chatTextParts(part, (id) => titleOf(id) !== undefined)) {
      if (p.kind === 'text') {
        // The space that stood before the name is enough.
        out += cut && /(^|\s)$/.test(out) ? p.raw.replace(/^[ \t]+/, '') : p.raw;
        cut = false;
        continue;
      }
      const link = chatHref(p.id) ? chatLinkMarkdown(titleOf(p.id) ?? p.label, p.id) : null;
      if (!link) { out += p.raw; continue; }
      if (!tags.has(p.id)) tags.set(p.id, link);
      cut = true;
    }
    return out;
  };
  const head = take(before.shown);
  take(before.tags);
  if (tags.size === 0) return text;
  return joinTagged(head.trim() === '' ? '' : head, [...tags.values()].join('\n'));
}
