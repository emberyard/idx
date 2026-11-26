import { CHAT_LINKS, chatIdFromHref } from '#config';

/*
 * tickets 151 / 152: what a link or a mentioned path in an assistant message is, and where it opens. Pure helpers; the
 * React side is ChatLinks.tsx.
 */

/** What an `<a href>` in a reply points at. `blocked`: javascript:, data: and the like, never opened anywhere. */
export type LinkTarget =
  | { kind: 'web'; url: string }
  | { kind: 'mail'; url: string }
  | { kind: 'file'; path: string }
  /** ticket 1497: `idx://chat/<id>`: opens that chat. */
  | { kind: 'chat'; id: string }
  | { kind: 'blocked' };

const SCHEME_RE = /^([a-z][a-z0-9+.-]*):/i;
// C0/C1 controls and whitespace the URL parser would drop (so `java\tscript:` reads as javascript:).
const CONTROL_RE = /[\u0000- \u007F-\u009F]/g;

export function linkTarget(href: string | undefined): LinkTarget {
  const raw = (href ?? '').replace(CONTROL_RE, '');
  if (raw === '') return { kind: 'blocked' };
  const scheme = SCHEME_RE.exec(raw)?.[1]?.toLowerCase();
  if (scheme === 'http' || scheme === 'https') {
    try { new URL(raw); return { kind: 'web', url: raw }; } catch { return { kind: 'blocked' }; }
  }
  if (scheme === 'mailto') return { kind: 'mail', url: raw };
  const chat = chatIdFromHref(raw);
  if (chat !== null) return { kind: 'chat', id: chat };
  if (scheme === 'file') {
    try {
      const u = new URL(raw);
      return u.host === '' || u.host === 'localhost' ? { kind: 'file', path: decodeURIComponent(u.pathname) } : { kind: 'blocked' };
    } catch { return { kind: 'blocked' }; }
  }
  if (scheme) return { kind: 'blocked' };
  // A relative or ~ link (`[spec](docs/spec.md)`) is a path (ticket 634: checked on disk before it is a link); an in-page anchor is not.
  const path = safeDecode(raw.replace(/[?#].*$/, ''));
  return path && !path.startsWith('//') ? { kind: 'file', path } : { kind: 'blocked' };
}

const safeDecode = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

const EXTENSIONS: ReadonlySet<string> = new Set(CHAT_LINKS.fileExtensions);
const BROWSER_EXT: ReadonlySet<string> = new Set(CHAT_LINKS.browserExtensions);
const IMAGE_EXT: ReadonlySet<string> = new Set(CHAT_LINKS.imageExtensions);
const BARE_EXT: ReadonlySet<string> = new Set(CHAT_LINKS.bareNameExtensions);
const extOf = (p: string): string => /\.([A-Za-z0-9]+)$/.exec(p)?.[1]?.toLowerCase() ?? '';
// Path characters: no spaces (inline code may allow them for absolute paths), no quotes, brackets or shell syntax.
const SEGMENT_RE = /^[\w@+.,~=-]+$/;

/**
 * Conservative: a path shape (absolute, `./`, `../` or relative segments) ending in a known file extension. Spaces are
 * allowed only in an absolute path (macOS folders such as "Application Support"), and only when `allowSpaces` (inline code,
 * where the whole span is the path).
 */
export function looksLikeFilePath(text: string, allowSpaces = false): boolean {
  const s = text.trim();
  if (s === '' || s !== text || s.length > CHAT_LINKS.maxPathLength) return false;
  if (SCHEME_RE.test(s) || s.startsWith('//') || s.startsWith('~')) return false;
  if (!EXTENSIONS.has(extOf(s))) return false;
  const abs = s.startsWith('/');
  const segments = (abs ? s.slice(1) : s.replace(/^(\.\.?\/)+/, '')).split('/');
  if (segments.some((seg) => seg === '' || seg === '.' || seg === '..')) return false;
  const spaced = allowSpaces && abs;
  if (!segments.every((seg) => SEGMENT_RE.test(spaced ? seg.replace(/ /g, '_') : seg))) return false;
  // The file name has a stem: `.json` alone or `...md` is not a file mention.
  const name = segments.at(-1) ?? '';
  return /^[^.]*[\w@+-][^/]*\.[A-Za-z0-9]+$/.test(name) && !/^\d+(\.\d+)+$/.test(name);
}

/** Path-shaped runs in prose (bounded by whitespace or punctuation), with their offsets. */
const TEXT_PATH_RE = /(?<![\w/.~@-])(?:\/|\.{1,2}\/)?[\w@+-][\w@+.,=-]*(?:\/[\w@+.,=-]+)*\.[A-Za-z0-9]{1,8}(?![\w/])/g;

export function findPathsInText(text: string): { start: number; end: number; path: string }[] {
  const out: { start: number; end: number; path: string }[] = [];
  for (const m of text.matchAll(TEXT_PATH_RE)) {
    // A trailing comma or full stop belongs to the sentence.
    const path = m[0].replace(/[.,]+$/, '');
    if (!looksLikeFilePath(path)) continue;
    // Bare file names in prose are too ambiguous ("index.ts" is usually the project's): a name needs a folder unless
    // the extension is something Claude makes for the user to look at.
    if (!path.includes('/') && !BARE_EXT.has(extOf(path))) continue;
    out.push({ start: m.index, end: m.index + path.length, path });
  }
  return out;
}

const unprivate = (p: string): string => p.replace(/^\/private(?=\/(?:tmp|var|etc)\/)/, '');
const trimSlash = (p: string): string => p.replace(/\/+$/, '');

/** Normalises `a/./b/../c` → `a/c` (no filesystem access). */
function normalize(p: string): string {
  const abs = p.startsWith('/');
  const out: string[] = [];
  for (const seg of p.split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') out.pop(); else out.push(seg);
  }
  return `${abs ? '/' : ''}${out.join('/')}`;
}

/** A mentioned path made absolute against the chat's project folder (relative paths are relative to it). */
export function resolveMentioned(root: string, path: string): string {
  if (path.startsWith('/')) return normalize(path);
  return normalize(`${trimSlash(root)}/${path}`);
}

/** The path relative to the project when it is inside it (/private/tmp ≡ /tmp), else null. */
export function insideProject(root: string, abs: string): string | null {
  if (!root) return null;
  const base = `${trimSlash(unprivate(root))}/`;
  const a = unprivate(abs);
  return a.startsWith(base) && a.length > base.length ? a.slice(base.length) : null;
}

/** `/Users/r/a b#1.html` → `file:///Users/r/a%20b%231.html`. */
export const fileHref = (abs: string): string => `file://${abs.split('/').map(encodeURIComponent).join('/')}`;

/**
 * Where a file opens: HTML pages in the Browser panel (file://); other files inside the project in the Files viewer;
 * anything outside the project in the Browser panel too (Chromium shows text, images and PDFs; the Files viewer only
 * reads inside a project).
 */
export type FileOpen = { kind: 'files'; rel: string } | { kind: 'browser'; url: string };
export function fileOpenTarget(root: string, abs: string): FileOpen {
  const rel = insideProject(root, abs);
  if (rel !== null && !BROWSER_EXT.has(extOf(abs))) return { kind: 'files', rel };
  return { kind: 'browser', url: fileHref(abs) };
}

export const isImagePath = (p: string): boolean => IMAGE_EXT.has(extOf(p));
export const isHtmlPath = (p: string): boolean => BROWSER_EXT.has(extOf(p));

/**
 * ticket 152: what a SendUserFile call sent. The CLI's tool input is `{ files: string[] (absolute or relative to the
 * session cwd), caption?: string, status: 'normal' | 'proactive', display?: 'render' | 'attach' }`; the input also
 * accepts a single string for `files`.
 */
export interface SentFiles { files: string[]; caption: string | null; display: 'render' | 'attach' | null }
export function sentFiles(input: unknown): SentFiles | null {
  if (!input || typeof input !== 'object') return null;
  const o = input as Record<string, unknown>;
  const raw = typeof o.files === 'string' ? [o.files] : Array.isArray(o.files) ? o.files : [];
  const files = raw.filter((f): f is string => typeof f === 'string' && f.trim() !== '');
  if (files.length === 0) return null;
  const display = o.display === 'render' || o.display === 'attach' ? o.display : null;
  return { files, caption: typeof o.caption === 'string' && o.caption.trim() !== '' ? o.caption : null, display };
}
