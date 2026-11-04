import { createContext } from 'react';
import { fileUrl } from '../lib/fileUrl';

/** ticket 917: the folder of the markdown file being shown as a page; relative image paths in it resolve against this folder. Null in a chat. */
export const MarkdownBaseContext = createContext<string | null>(null);

const SCHEME = /^[a-z][a-z0-9+.-]*:/i;
const safeDecode = (s: string): string => { try { return decodeURIComponent(s); } catch { return s; } };

/**
 * ticket 917: the app's file address for an image a markdown file names by a path (`./img/a.png`, `../a.png`, `/Users/r/a.png`), or null when it
 * is not a local path (a web address, `data:`, anything with a scheme: the page's policy loads only local pictures).
 */
export function localImageUrl(dir: string, src: string | undefined): string | null {
  const raw = (src ?? '').trim();
  if (raw === '' || SCHEME.test(raw) || raw.startsWith('//')) return null;
  const path = safeDecode(raw.replace(/[?#].*$/, ''));
  if (path.includes('\0')) return null;
  const parts: string[] = [];
  for (const seg of (path.startsWith('/') ? path : `${dir}/${path}`).split('/')) {
    if (seg === '' || seg === '.') continue;
    if (seg === '..') parts.pop(); else parts.push(seg);
  }
  return fileUrl(`/${parts.join('/')}`);
}
