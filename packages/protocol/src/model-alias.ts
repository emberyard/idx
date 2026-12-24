/**
 * ticket 1860: an alias (`opus`, `sonnet`, `default`) says no version; the id a turn reports does. Pure: every name and version here is read
 * from a reported id. Nothing is known about which models exist.
 */
import { MODELS } from './config.js';
import { MODEL_ALIAS } from './config-model-alias.js';

export interface ModelChange { model: string; was: string; at: number; messageId?: string | undefined }
/** What one account's alias last answered as. `tops` holds the newest id seen per family, so an older CLI still running never re-announces. */
export interface SeenAlias { model: string; at: number; tops: Record<string, string>; change?: ModelChange | undefined }
export type ModelSeen = Record<string, Record<string, SeenAlias>>;

/** The alias a chat asked for (`opus[1m]` → `opus`), or null when it asked for an exact id or let another CLI's router pick. */
export function aliasKey(requested: string | null | undefined): string | null {
  const word = (requested || MODELS.defaultAlias).toLowerCase().replace(/\[[^\]]*\]$/, '');
  return /^[a-z]+$/.test(word) && word !== MODELS.autoAlias ? word : null;
}

interface Exact { family: string; word: string; version: number[] }

/** Family and version of a reported id; null when it carries no version. A date stamp, a `[..]` tag and a `-v1:0` suffix say nothing. */
export function exactModel(id: string): Exact | null {
  const clean = id.toLowerCase().replace(/\[[^\]]*\]$/, '').replace(/-v\d+(?::\d+)?$/, '').replace(/-\d{8}$/, '');
  const words = clean.slice(clean.lastIndexOf('.anthropic.') >= 0 ? clean.lastIndexOf('.anthropic.') + '.anthropic.'.length : 0).split('-');
  // Version numbers are short digit groups; they may sit before or after the family word.
  const version = words.filter((w) => /^\d{1,3}(\.\d{1,3})*$/.test(w)).flatMap((w) => w.split('.').map(Number));
  const names = words.filter((w) => /^[a-z]+$/.test(w));
  const word = names.at(-1);
  return word === undefined || version.length === 0 ? null : { family: names.join('-'), word, version };
}

/** The exact model, only when `id` really is an answer to `alias`: a family word must be in the id (a fallback to another family is not). */
function answerTo(alias: string, id: string): Exact | null {
  const exact = exactModel(id);
  if (!exact) return null;
  return alias === MODELS.defaultAlias || exact.family.split('-').includes(alias) ? exact : null;
}

const newer = (a: number[], b: number[]): boolean => {
  for (let i = 0; i < Math.max(a.length, b.length); i++) if ((a[i] ?? 0) !== (b[i] ?? 0)) return (a[i] ?? 0) > (b[i] ?? 0);
  return false;
};
const title = (w: string): string => `${w.charAt(0).toUpperCase()}${w.slice(1)}`;

/** What stands beside an alias: "5.6" for a family alias, "Opus 5.6" for the default one (its name says no family). Null = say nothing. */
export function aliasVersion(alias: string, id: string | undefined): string | null {
  const exact = id === undefined ? null : answerTo(alias, id);
  if (!exact) return null;
  const v = exact.version.join('.');
  return alias === MODELS.defaultAlias ? `${title(exact.word)} ${v}` : v;
}

/** "Opus is now 5.6 (was 5.5)" from the two reported ids; null when either says nothing. */
export function movedText(alias: string, now: string, was: string): string | null {
  const a = aliasVersion(alias, now);
  const b = aliasVersion(alias, was);
  return a === null || b === null ? null : MODEL_ALIAS.copy.moved(alias === MODELS.defaultAlias ? MODELS.autoLabel : title(alias), a, b);
}

/**
 * The record after one more answer. `change` is new only when the id is a newer version than any this alias answered with in the same
 * family: a capped or older model never counts as news. Returns undefined when `id` is not an answer to `alias`.
 */
export function noteAnswer(before: SeenAlias | undefined, alias: string, id: string, at: number, messageId?: string): SeenAlias | undefined {
  const exact = answerTo(alias, id);
  if (!exact) return undefined;
  const top = before?.tops[exact.family];
  const topVersion = top === undefined ? undefined : exactModel(top)?.version;
  const isNews = topVersion !== undefined && newer(exact.version, topVersion);
  const raise = topVersion === undefined || isNews;
  return {
    model: id, at,
    tops: raise ? { ...before?.tops, [exact.family]: id } : before!.tops,
    ...(isNews ? { change: { model: id, was: top!, at, ...(messageId === undefined ? {} : { messageId }) } } : before?.change ? { change: before.change } : {}),
  };
}
