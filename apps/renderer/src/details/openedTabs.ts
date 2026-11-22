import { DETAILS } from '#config';
import { basename } from '../lib/fileUrl';
import { fileKindOf } from './fileKinds';

/**
 * ticket 1338: a name too long for a tab is cut in the middle, so its start and its extension both show: "4722216…fb.png".
 * `max` counts the "…". A name with no extension keeps its start and its last few letters.
 */
export function middleCut(name: string, max: number = DETAILS.tabNameMaxChars, tailChars: number = DETAILS.tabNameTailChars): string {
  if (name.length <= max) return name;
  const dot = name.lastIndexOf('.');
  const ext = dot > 0 && name.length - dot <= 8 ? name.slice(dot) : '';
  const stem = ext ? name.slice(0, dot) : name;
  const tail = stem.slice(-(ext ? tailChars : tailChars * 2)) + ext;
  const head = Math.max(1, max - 1 - tail.length);
  return `${name.slice(0, head)}…${tail}`;
}

/** A random-code stem: hex of 12 or more, a UUID, or 20+ letters and digits mixed with no separator (a word name has dashes or spaces). */
const HASHY = [/^[0-9a-f]{12,}$/i, /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i, /^(?=.*\d)(?=.*[a-z])[a-z0-9]{20,}$/i];

/** True for a picture whose file name says nothing to a person (a pasted or captured picture saved under a code). */
export function isHashPicture(path: string): boolean {
  const kind = fileKindOf(path);
  if (kind !== 'image' && kind !== 'svg') return false;
  const name = basename(path);
  const dot = name.lastIndexOf('.');
  const stem = (dot > 0 ? name.slice(0, dot) : name).replace(/^(image|paste|pasted|screenshot|clipboard)[-_ ]?/i, '');
  return HASHY.some((re) => re.test(stem));
}

/** The number the next code-named picture gets: one more than the highest still open (so names never repeat among open tabs). */
export function nextPictureNumber(pictures: Readonly<Record<string, number>>): number {
  return Object.values(pictures).reduce((n, x) => Math.max(n, x), 0) + 1;
}

/** A file tab's name: "Picture N" for a code-named picture, else its base name, cut in the middle when long. */
export function fileTabName(path: string, pictureNo: number | undefined): string {
  return pictureNo !== undefined ? DETAILS.copy.pictureName(pictureNo) : middleCut(basename(path));
}
