import { CHAT_LINKS } from '#config';
import { GITHUB_REF, githubRefUrl } from '../links/smartLink';

/*
 * ticket 634: the one detector for links in an assistant message. It finds every web URL, file:// URL and path-shaped run in a
 * piece of text (prose, inline code or one line of a code block). It only proposes: a path becomes a link once main says a
 * readable file or folder is there (ChatLinks.resolve), so a loose shape here costs one cached stat, never a wrong link.
 */

export interface LinkHit {
  start: number;
  end: number;
  /** `web`: an http(s) URL; `file`: a path (absolute, `~/…` or relative to the chat's folder), with an optional `:line[:col]`. */
  kind: 'web' | 'file';
  value: string;
}

/** `prose`: Markdown text (bare names need a known extension); `code`: inline code or a code block line (any path shape). */
export type DetectMode = 'prose' | 'code';

const EXTENSIONS: ReadonlySet<string> = new Set(CHAT_LINKS.fileExtensions);
const BARE_EXT: ReadonlySet<string> = new Set(CHAT_LINKS.bareNameExtensions);
const extOf = (p: string): string => /\.([A-Za-z0-9]+)$/.exec(p)?.[1]?.toLowerCase() ?? '';

const URL_RE = /\b(?:https?|file):\/\/[^\s<>"'`]+/gi;
// One path segment: may start with a dot (`.config`), never with a space; `~` allowed inside (`a~b`).
const SEG = String.raw`\.?[\w@+,=%-][\w@+.,=~%-]*`;
const LINE = String.raw`(?::\d{1,7}(?::\d{1,7})?)?`;
const BEFORE = String.raw`(?<![\w/.~@%:\\-])`;
// Absolute or ~ paths: folder names may hold single spaces ("Application Support"); the last name may not (prose would run on).
// ticket 1331: a name that ends a clause ("shot.png, src/sync.ts") is not joined to the next word as one folder name with a space in it.
const ABS_RE = new RegExp(`${BEFORE}(~?/(?:${SEG}(?:(?<![,;]) ${SEG})*/)*${SEG}/?|~/?)(${LINE})(?![\\w/])`, 'g');
const REL_RE = new RegExp(`${BEFORE}((?:\\.{1,2}/)*${SEG}(?:/${SEG})*/?)(${LINE})(?![\\w/])`, 'g');

const safeDecode = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

/** Trailing sentence punctuation and unbalanced closing brackets are not part of a URL. */
function trimUrl(url: string): string {
  let u = url;
  for (;;) {
    const last = u.at(-1) ?? '';
    if (/[.,;:!?'"*_]/.test(last)) { u = u.slice(0, -1); continue; }
    const pair = ({ ')': '(', ']': '[', '}': '{' } as Record<string, string>)[last];
    if (pair && u.split(pair).length <= u.split(last).length - 1) { u = u.slice(0, -1); continue; }
    return u;
  }
}

/** `file:///a/b%20c.html` -> `/a/b c.html`; null for a remote host or a broken URL. */
export function fileUrlPath(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'file:' || (u.host !== '' && u.host !== 'localhost')) return null;
    const p = safeDecode(u.pathname);
    return p.startsWith('/') && !p.includes('\0') ? p : null;
  } catch { return null; }
}

const overlaps = (taken: readonly LinkHit[], s: number, e: number): boolean => taken.some((h) => s < h.end && e > h.start);

function trimPath(raw: string): string {
  // A trailing comma / full stop belongs to the sentence (a trailing slash on a folder is kept).
  return raw.replace(/[.,]+$/, '');
}

function absOk(p: string): boolean {
  if (p.startsWith('//')) return false;
  if (p === '~' || p === '~/') return true;
  const segs = p.replace(/^~?\//, '').replace(/\/$/, '').split('/').filter(Boolean);
  // `/approve` (a slash command) or `/s` is not a path; two names or a file extension is.
  return segs.length >= 2 || extOf(p) !== '';
}

function relOk(p: string, mode: DetectMode): boolean {
  const bare = p.replace(/^(\.\.?\/)+/, '');
  if (bare === '' || /^[\d./,-]+$/.test(bare)) return false; // 1/2, 3.14, 2026-10-27
  const ext = extOf(bare);
  if (mode === 'code') return p.includes('/') ? /[A-Za-z]/.test(bare) : EXTENSIONS.has(ext) && /^[^.]*[\w@+-][^/]*\.[A-Za-z0-9]+$/.test(bare);
  // Prose: a known extension, and a folder unless the extension is something made for the user to look at.
  if (!EXTENSIONS.has(ext) || !/[\w@+-][^/]*\.[A-Za-z0-9]+$/.test(bare)) return false;
  return p.includes('/') || BARE_EXT.has(ext);
}

/** Every link candidate in `text`, in order, never overlapping. */
export function findLinksInText(text: string, mode: DetectMode = 'prose'): LinkHit[] {
  if (text.length === 0) return [];
  const hits: LinkHit[] = [];
  for (const m of text.matchAll(URL_RE)) {
    const url = trimUrl(m[0]);
    const start = m.index;
    if (/^file:/i.test(url)) {
      const path = fileUrlPath(url);
      if (path) hits.push({ start, end: start + url.length, kind: 'file', value: path });
    } else {
      try { new URL(url); hits.push({ start, end: start + url.length, kind: 'web', value: url }); } catch { /* not a URL */ }
    }
  }
  // owner/repo#N in prose is a GitHub issue or pull request (a lone #N is not: it needs the repository).
  if (mode === 'prose') {
    for (const m of text.matchAll(GITHUB_REF)) {
      const start = m.index; const end = start + m[0].length;
      if (!overlaps(hits, start, end)) hits.push({ start, end, kind: 'web', value: githubRefUrl(m[1]!, m[2]!, m[3]!) });
    }
  }
  const add = (re: RegExp, ok: (p: string) => boolean) => {
    for (const m of text.matchAll(re)) {
      const path = trimPath(m[1] ?? '');
      const suffix = path.length === (m[1] ?? '').length ? (m[2] ?? '') : '';
      const start = m.index;
      const end = start + path.length + suffix.length;
      if (path === '' || path.length > CHAT_LINKS.maxPathLength || !ok(path) || overlaps(hits, start, end)) continue;
      // `Application%20Support` is a URL-encoded space.
      hits.push({ start, end, kind: 'file', value: (/%[0-9A-Fa-f]{2}/.test(path) ? safeDecode(path) : path) + suffix });
    }
  };
  add(ABS_RE, absOk);
  add(REL_RE, (p) => relOk(p, mode));
  return hits.sort((a, b) => a.start - b.start);
}

/**
 * Inline code and a code block line: when the whole (trimmed) span is one path, that is the candidate, spaces and all
 * (`/Users/r/Library/Application Support/App/my page.html`). Null when the span is not path-shaped as a whole.
 */
export function wholeSpanPath(text: string): string | null {
  const s = text.trim();
  if (s === '' || s.length > CHAT_LINKS.maxPathLength || /[\n\t<>"`|*?]/.test(s)) return null;
  if (/^file:\/\//i.test(s)) return fileUrlPath(s);
  if (!(s.startsWith('/') || s.startsWith('~/'))) return null;
  if (s.startsWith('//') || /\s{2,}|\s\/|\/\s/.test(s)) return null;
  return absOk(s.replace(/:\d{1,7}(?::\d{1,7})?$/, '')) ? s : null;
}
