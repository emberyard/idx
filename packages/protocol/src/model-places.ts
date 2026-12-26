/**
 * ticket 2057: where an OpenCode model runs, read from the provider its id and name report ("venice/…", "Venice/…"). Nothing is guessed from an
 * address: a tunnel on localhost can lead to a rented server, so only a provider that says it runs here counts as on this Mac, and a model is
 * called free only when that is known. An unknown cost stays unsaid. One set of rules for the Mac's list and the phones'.
 */
import { COMPOSER_PICKERS } from './config-pickers.js';

const P = COMPOSER_PICKERS.places;

export type PlaceKind = 'mac' | 'own' | 'venice' | 'free' | 'other';
export interface Place { id: string; kind: PlaceKind; label: string; short: string }
export type ModelCost = 'free' | 'paid' | undefined;

const ORDER: readonly PlaceKind[] = ['mac', 'own', 'venice', 'free', 'other'];
const hasWord = (text: string, word: string): boolean => new RegExp(`(^|[^a-z0-9])${word.replace(/[.]/g, '\\.')}([^a-z]|$)`, 'i').test(text);

/** The provider's own words say it runs on this Mac, and none says it runs somewhere else. */
export const saysElsewhere = (words: string): boolean => P.runsElsewhere.some((w) => hasWord(words, w));
export const runsOnThisMac = (words: string): boolean => P.runsHere.some((w) => hasWord(words, w)) && !saysElsewhere(words);

/** "Venice/Qwen" + `venice/qwen` -> the provider's id and name, and the model's own name. */
export function providerParts(row: { value: string; label: string }): { id: string; name: string; model: string } {
  const slash = row.value.indexOf('/');
  const id = slash > 0 ? row.value.slice(0, slash) : '';
  const cut = id === '' ? -1 : row.label.indexOf('/');
  return { id, name: cut > 0 ? row.label.slice(0, cut).trim() : id, model: cut > 0 ? row.label.slice(cut + 1).trim() : row.label };
}

/** `custom` = the person's own configured providers (id -> their name), as OpenCode's config names them. */
export function placeOf(row: { value: string; label: string }, custom: ReadonlyMap<string, string> = new Map()): Place {
  const { id, name } = providerParts(row);
  const own = custom.get(id);
  if (id !== '' && runsOnThisMac(`${id} ${own ?? name}`)) return { id: 'mac', kind: 'mac', label: P.mac, short: P.macShort };
  if (hasWord(id, 'venice')) return { id: 'venice', kind: 'venice', label: P.venice, short: P.venice };
  if (id === '' || id === 'opencode') return { id: 'free', kind: 'free', label: P.openCode, short: P.openCode };
  if (own !== undefined) return { id: `own:${id}`, kind: 'own', label: own, short: own };
  return { id: `other:${id}`, kind: 'other', label: name, short: name };
}

/** Known cost only: this Mac and a model that says it is free; Venice is billed by use. Everything else is unsaid. */
export function costOf(row: { value: string; label: string }, place: Place = placeOf(row)): ModelCost {
  if (place.kind === 'mac') return 'free';
  if (place.kind === 'venice') return 'paid';
  if (place.kind === 'free' && (hasWord(row.label, 'free') || /[-:]free$/i.test(row.value))) return 'free';
  return undefined;
}

export const sortPlaces = (places: readonly Place[]): Place[] => [...places].sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind) || a.label.localeCompare(b.label));

export type UncensoredSource = 'you' | 'provider' | 'name';

/** The model's own id or name says it is uncensored (any provider). */
export const namedUncensored = (row: { value: string; label: string }): boolean => {
  const text = `${row.value} ${row.label}`.toLowerCase();
  return COMPOSER_PICKERS.uncensored.words.some((w) => text.includes(w));
};

/** The one answer and where it comes from: the person's mark, then the provider's own flag, then the words; null = not marked uncensored. */
export function uncensoredSource(row: { value: string; label: string; venice?: { uncensored?: boolean | undefined } | undefined; marked?: boolean | undefined }): UncensoredSource | null {
  if (row.marked !== undefined) return row.marked ? 'you' : null;
  if (row.venice?.uncensored === true) return 'provider';
  return namedUncensored(row) ? 'name' : null;
}

export interface PlaceSection<T> { place: Place; /** "free" or "pay per use", when every row of the place is known so. */ cost: string | null; rows: T[]; /** All the place's rows, when only the first few are drawn ("Show all N"). */ total?: number | undefined }

/** The places a list's models run in, in the fixed order. */
export const placesOf = <T extends { value: string; label: string }>(rows: readonly T[], custom?: ReadonlyMap<string, string>): Place[] =>
  sortPlaces([...new Map(rows.map((r) => { const p = placeOf(r, custom); return [p.id, p] as const; })).values()]);

/**
 * OpenCode's list by place: `rows` are already filtered (search, Uncensored). `place` = 'all' or one place id. In All, not searching, a long
 * place shows its first few and any row in use, with its total; `open` holds the places the person opened whole.
 */
export function placeSections<T extends { value: string; label: string }>(rows: readonly T[], places: readonly Place[], o: { place: string; searching: boolean; open: ReadonlySet<string>; inUse: (r: T) => boolean; custom?: ReadonlyMap<string, string> | undefined }): PlaceSection<T>[] {
  return places.flatMap((place): PlaceSection<T>[] => {
    if (o.place !== 'all' && o.place !== place.id) return [];
    const mine = rows.filter((r) => placeOf(r, o.custom).id === place.id);
    if (mine.length === 0) return [];
    const cost = mine.every((r) => costOf(r, place) === 'free') ? P.costFree : place.kind === 'venice' ? P.costPaid : null;
    const short = o.place === 'all' && !o.searching && !o.open.has(place.id) && mine.length > P.shortGroup;
    return [short ? { place, cost, rows: mine.filter((r, i) => i < P.shortGroup || o.inUse(r)), total: mine.length } : { place, cost, rows: mine }];
  });
}
