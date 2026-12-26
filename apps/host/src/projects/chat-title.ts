import { basename } from 'node:path';
import { CHAT_TITLE, DEFAULT_SESSION_TITLE } from '@idx/protocol/config';
import { plainChatText } from '@idx/protocol/config-chat-links';
import { hideSecrets } from '@idx/protocol/secret-mask';

/**
 * IDX-180: the one place a chat title is made from text. Pure (no model call, no I/O): a first message, a CLI's own
 * generated title and a one-time migration all go through `shortTitle`, so every surface shows the same short line.
 */

const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
const WIDE = /[\u1100-\u115F\u2E80-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE6F\uFF00-\uFF60\uFFE0-\uFFE6]|\p{Extended_Pictographic}|[\u{20000}-\u{3FFFD}]/u;
const widthOf = (g: string): number => (WIDE.test(g) ? CHAT_TITLE.wideWeight : 1);
const graphemes = (s: string): string[] => Array.from(segmenter.segment(s), (x) => x.segment);
const widthOfText = (s: string): number => graphemes(s).reduce((n, g) => n + widthOf(g), 0);

/** Sentence enders: Latin ones need a following space or the end, CJK ones end a sentence on their own. */
const SENTENCE_END = /(?:[.!?]+(?=\s|$))|[。！？]+/gu;
const URL_RE = /\b(?:https?:\/\/|www\.)[^\s<>"')\]]+/giu;
// A pasted path (a match starts only where a run starts, so one long run of word characters is read once, not once per
// character): absolute (/Users/x/y), home (~/x), relative (./x, ../x), Windows (C:\x), or src/a/b.ts with 2+ separators.
const PATH_RE = /(?:[A-Za-z]:\\[^\s]+|(?:~|\.{1,2})?\/[^\s/]+(?:\/[^\s/]*)+|(?<![\w.-])[\w.-]+(?:\/[\w.@-]+){2,})/gu;
// Attachment and paste markers the composer or a CLI leaves in a prompt.
const MARKER_RE = /\[(?:Image|Pasted text|Pasted image|Attachment|File)[^\]]*\]|<\/?(?:file|image|attachment|system-reminder|command-(?:name|message|args)|local-command-[a-z]+)[^>]*>|(?:^|\s)@[\w./~-]+(?=\s|$)/giu;

const keepLower = new Set<string>(CHAT_TITLE.keepLowercase);

function stripMarkdown(line: string): string {
  return line
    .replace(/!\[[^\]]*\]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^\s{0,3}(?:#{1,6}\s+|>+\s?|[-*+]\s+|\d+[.)]\s+|-\s\[[ xX]\]\s+)/, '')
    .replace(/(\*\*|__)(.+?)\1/g, '$2')
    .replace(/(^|[\s(])[*_]([^*_\s][^*_]*?)[*_](?=[\s).,;:!?]|$)/g, '$1$2')
    .replace(/~~(.+?)~~/g, '$1')
    .replace(/`+([^`]*)`+/g, '$1')
    .replace(/[`|]+/g, ' ');
}

/** Paths keep their file name ("fix src/app/main.ts crash" -> "fix main.ts crash"); a bare directory is dropped. */
function pathsToNames(text: string): string {
  return text.replace(PATH_RE, (m) => {
    const name = basename(m.replace(/\\/g, '/').replace(/[.,;:!?)]+$/, ''));
    return /\.[A-Za-z0-9]{1,8}$/.test(name) ? name : ' ';
  });
}

function hostOf(url: string): string {
  try { return new URL(url.startsWith('http') ? url : `https://${url}`).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/** Cut `text` (already one clean line) to `maxWidth`: at a word boundary when that keeps enough, else mid-word, then an ellipsis. */
function cut(text: string, maxWidth: number): string {
  if (widthOfText(text) <= maxWidth) return text;
  const room = maxWidth - widthOf(CHAT_TITLE.ellipsis);
  let width = 0; let end = 0; let lastSpace = -1;
  const gs = graphemes(text);
  for (const g of gs) {
    const w = widthOf(g);
    if (width + w > room) break;
    width += w; end += g.length;
    if (/\s/.test(g)) lastSpace = end - g.length;
  }
  const head = text.slice(0, end);
  const atWord = lastSpace > 0 ? text.slice(0, lastSpace) : '';
  const useWord = atWord !== '' && widthOfText(atWord) >= maxWidth * CHAT_TITLE.wordCutShare;
  const out = (useWord ? atWord : head).replace(/[\s.,;:!?\-–—(\[{'"“‘]+$/u, '');
  return `${out}${CHAT_TITLE.ellipsis}`;
}

function sentenceCase(text: string): string {
  const first = text.split(/\s/, 1)[0] ?? '';
  const letters = first.replace(/[^\p{L}]/gu, '');
  if (!letters) return text;
  // ALL-CAPS shouting reads as a title in lower case; code-like or mixed-case first words are left alone.
  const shouting = widthOfText(text) > 8 && text === text.toLocaleUpperCase() && text !== text.toLocaleLowerCase();
  const src = shouting ? text.toLocaleLowerCase() : text;
  const word = src.split(/\s/, 1)[0] ?? '';
  if (!shouting && (keepLower.has(word) || /[^\p{L}'’]/u.test(word) || word !== word.toLocaleLowerCase())) return src;
  const [head = '', ...rest] = graphemes(src);
  return head.toLocaleUpperCase() + rest.join('');
}

/** First sentence(s) of one cleaned line, taking more while the result is too short to mean anything. */
function leadSentence(line: string): string {
  const ends = [...line.matchAll(SENTENCE_END)];
  let out = line;
  for (const m of ends) {
    const upto = line.slice(0, (m.index ?? 0) + m[0].length);
    if (/\b(?:e\.g|i\.e|etc|vs|mr|mrs|dr)\.$/i.test(upto)) continue; // an abbreviation, not a sentence end
    if (widthOfText(upto) >= CHAT_TITLE.minSentenceWidth) { out = upto; break; }
  }
  return out;
}

export interface TitleOpts {
  /** Image attachment paths sent with the message (used only when the text says nothing). */
  images?: readonly string[] | undefined;
  /** Longest title in display width (default CHAT_TITLE.maxWidth). */
  maxWidth?: number | undefined;
}

/** The window's label line above a pasted block, then the block itself (paste.ts `composeMessage`). */
const PASTE_BLOCK_RE = /(?:^|\n)Pasted text(?: \d+)?:\n(`{3,})\n([\s\S]*?)(?:\n\1|$)/u;
const PASTE_LABEL_RE = /^Pasted text(?: \d+)?:[ \t]*$/gmu;

/** The cleaned, uncut text of the first meaningful line/sentence, or '' when nothing usable is left. */
export function cleanChatText(raw: string): string {
  const text = hideSecrets(raw); // ticket 1909: before any cut
  const lead = cleanHead(text);
  if (lead) return lead;
  // A message that is only a paste is named from the paste's first words, never from its label.
  const paste = PASTE_BLOCK_RE.exec(text.slice(0, CHAT_TITLE.readMaxChars * 2).replace(/\r\n?/g, '\n'));
  if (!paste) return '';
  // Pasted lines are separate lines (a log, a list), not wrapped prose: the first line that says something names the chat.
  for (const line of paste[2]!.split('\n')) {
    const named = cleanHead(line);
    if (named) return named;
  }
  return '';
}

function cleanHead(text: string): string {
  // Fences are removed over the whole text (linear), then only the head is read: the title is in the first line or two, and
  // every later step is bounded, so a huge first message can never hold up the host.
  let t = text.replace(/\r\n?/g, '\n');
  t = t.replace(/```[\s\S]*?(?:```|$)/g, '\n').replace(/~~~[\s\S]*?(?:~~~|$)/g, '\n');
  // IDX-1884: a chat named in the message is its name in the title, never its link or id.
  t = plainChatText(t.slice(0, CHAT_TITLE.readMaxChars * 2)).slice(0, CHAT_TITLE.readMaxChars);
  t = t.replace(PASTE_LABEL_RE, ' ');
  t = t.replace(MARKER_RE, ' ');
  // A leading slash command ("/review the diff") names the work, not the title.
  t = t.replace(/^\s*\/[A-Za-z][\w:-]*(?=\s|$)/, ' ');
  const urls = t.match(URL_RE) ?? [];
  t = t.replace(URL_RE, ' ');
  t = pathsToNames(t);
  // The first paragraph, soft-wrapped lines joined; a markdown block line (heading, list, quote) ends it.
  const lines = t.split('\n');
  const BLOCK = /^\s{0,3}(?:#{1,6}\s|>|[-*+]\s|\d+[.)]\s)/;
  for (let i = 0; i < lines.length; i++) {
    let line = stripMarkdown(lines[i]!).replace(/\s+/g, ' ').trim();
    if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(line)) continue;
    for (let j = i + 1; j < lines.length && widthOfText(line) < CHAT_TITLE.maxWidth * 2; j++) {
      const next = lines[j]!;
      if (!next.trim() || BLOCK.test(next)) break;
      line = `${line} ${stripMarkdown(next).replace(/\s+/g, ' ').trim()}`.trim();
    }
    const lead = leadSentence(line).replace(/^["“'‘(\[]+|["”'’)\]]+$/gu, '').replace(/[\s.,;:\-–—。，、；：]+$/u, '').trim();
    if (lead) return lead;
  }
  const host = urls.map(hostOf).find(Boolean);
  return host ?? '';
}

/** What an empty message that carried only attachments or code is called. */
function emptyTitle(text: string, images: readonly string[] | undefined): string {
  if (images && images.length > 0) return images.some((p) => /screen\s*shot/i.test(basename(p))) ? CHAT_TITLE.screenshotOnly : CHAT_TITLE.imageOnly;
  if (/\[(?:Image|Pasted image)/i.test(text)) return /screen\s*shot/i.test(text) ? CHAT_TITLE.screenshotOnly : CHAT_TITLE.imageOnly;
  if (/```|~~~/.test(text)) return CHAT_TITLE.codeOnly;
  if (/\[(?:File|Attachment)|<file/i.test(text) || /(?:^|\s)@[\w./~-]+/.test(text)) return CHAT_TITLE.fileOnly;
  return '';
}

/** The short display title for `text`, or '' when there is nothing to name the chat by (the caller keeps "New chat"). */
export function shortTitle(text: string, opts: TitleOpts = {}): string {
  const lead = cleanChatText(text);
  if (!lead) return emptyTitle(text, opts.images);
  return cut(sentenceCase(lead), opts.maxWidth ?? CHAT_TITLE.maxWidth);
}

/** Same, with the "New chat" fallback; plus the full cleaned text for the tooltip (absent when nothing was cut). */
export function titleParts(text: string, opts: TitleOpts = {}): { title: string; full: string | undefined } {
  const title = shortTitle(text, opts) || DEFAULT_SESSION_TITLE;
  const lead = cleanChatText(text);
  const full = lead ? sentenceCase(lead).slice(0, CHAT_TITLE.fullMaxChars) : undefined;
  return { title, full: full && full !== title ? full : undefined };
}

/** A title the CLI generated itself: same cleaning, so a long Gemini summary is still one short line. */
export function cliTitle(text: string): { title: string; full: string | undefined } | undefined {
  const lead = cleanChatText(text);
  if (!lead) return undefined;
  const title = cut(sentenceCase(lead), CHAT_TITLE.maxWidth);
  return { title, full: title === lead ? undefined : lead.slice(0, CHAT_TITLE.fullMaxChars) };
}

/** A chat adopted from a terminal: the CLI's own title when it has one (custom or generated), else cleaned from its summary. */
export function importedTitle(cliOwn: string | undefined, summary: string): { title: string; titleSource: 'cli' | 'auto-local'; titleFull?: string } {
  const own = cliOwn ? cliTitle(cliOwn) : undefined;
  if (own) return { title: own.title, titleSource: 'cli', ...(own.full ? { titleFull: own.full } : {}) };
  const p = titleParts(summary);
  return { title: p.title, titleSource: 'auto-local', ...(p.full ? { titleFull: p.full } : {}) };
}
