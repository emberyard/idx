/**
 * Model search (IDX-1125, IDX-1370). One matcher for every model list: the desktop picker, the composer menu and the phone.
 *
 * - Case does not matter, and separators are all the same: space, `-`, `:`, `/`, `_` and `.` are ignored, so `q4km` finds `Q4_K_M`
 *   and `qwen3 coder 30b` finds `qwen3-coder:30b`.
 * - A higher tier always beats a lower one: exact, prefix, word start, substring, fuzzy (letters in order, close together), then one typo.
 * - The id, the name and any extra text (provider, agent, account, alias) can match; fuzzy and typo matching look at the id and name only,
 *   so a long description never makes everything match. Within a tier an id hit beats a name-only hit, then a longer shared start,
 *   then the shorter id.
 * - `modelMatchMarks` says which letters of a shown name matched, so a row can highlight them.
 */

export const MODEL_MATCH = { exact: 6, prefix: 5, word: 4, substring: 3, fuzzy: 2, typo: 1 } as const;
export type ModelMatchTier = keyof typeof MODEL_MATCH;

/** Letters and digits only, lower case. */
export function foldModelKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

/** Lower-case words split on anything that is not a letter or digit. */
function words(text: string): string[] {
  return text.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 0);
}

/** Folded text plus where each folded letter came from, and which folded positions start a word. */
interface Folded { text: string; from: number[]; starts: Set<number> }
function foldWithMap(text: string): Folded {
  let out = '';
  const from: number[] = [];
  const starts = new Set<number>();
  let prevAlnum = false;
  let prevLower = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    const low = ch.toLowerCase();
    const alnum = /[a-z0-9]/.test(low);
    if (alnum) {
      // A word starts after a separator, at a letter after a digit or a digit after a letter (`qwen3`, `70b`), or at a capital after lower case.
      const digit = /[0-9]/.test(low);
      const prev = out[out.length - 1];
      const kindChange = prev !== undefined && /[0-9]/.test(prev) !== digit;
      const camel = prevLower && ch !== low;
      if (!prevAlnum || kindChange || camel) starts.add(out.length);
      out += low;
      from.push(i);
      prevLower = ch === low && /[a-z]/.test(ch);
    } else prevLower = false;
    prevAlnum = alnum;
  }
  return { text: out, from, starts };
}

/** Positions of `query` as a subsequence of `text` (each letter as early as possible), or null. */
function subseqAt(query: string, text: string): number[] | null {
  const at: number[] = [];
  let i = 0;
  for (let j = 0; j < text.length && i < query.length; j++) {
    if (text[j] === query[i]) { at.push(j); i += 1; }
  }
  return i === query.length && query.length > 0 ? at : null;
}

/** A subsequence that stays close together (so `gpt` does not match letters scattered over a long id). */
function tightSubseq(query: string, text: string): number[] | null {
  if (query.length < 3) return null;
  const limit = Math.max(query.length * 3, query.length + 6);
  // Try each start of the first letter; keep the tightest.
  let best: number[] | null = null;
  for (let s = text.indexOf(query[0]!); s !== -1; s = text.indexOf(query[0]!, s + 1)) {
    const rest = subseqAt(query.slice(1), text.slice(s + 1));
    if (!rest) break;
    const at = [s, ...rest.map((p) => p + s + 1)];
    const span = at[at.length - 1]! - s + 1;
    if (span <= limit && (!best || span < best[best.length - 1]! - best[0]! + 1)) best = at;
  }
  return best;
}

/** Damerau–Levenshtein distance, stopping early above `max`. */
export function editDistance(a: string, b: string, max = 2): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  const d: number[][] = Array.from({ length: a.length + 1 }, (_, i) => [i, ...new Array<number>(b.length).fill(0)]);
  for (let j = 0; j <= b.length; j++) d[0]![j] = j;
  for (let i = 1; i <= a.length; i++) {
    let rowMin = Infinity;
    for (let j = 1; j <= b.length; j++) {
      const cost = a[i - 1] === b[j - 1] ? 0 : 1;
      let v = Math.min(d[i - 1]![j]! + 1, d[i]![j - 1]! + 1, d[i - 1]![j - 1]! + cost);
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, d[i - 2]![j - 2]! + 1);
      d[i]![j] = v;
      rowMin = Math.min(rowMin, v);
    }
    if (rowMin > max) return max + 1;
  }
  return d[a.length]![b.length]!;
}

/** Typos allowed for a typed word: none under 4 letters, one up to 7, two from 8. */
const typoBudget = (w: string): number => (w.length < 4 ? 0 : w.length < 8 ? 1 : 2);

/** A typed word matches a word of the name with a typo or two (against the word, or the same length of its start). */
function typoWord(chunk: string, tokens: readonly string[]): string | null {
  const max = typoBudget(chunk);
  if (max === 0) return null;
  for (const t of tokens) {
    if (editDistance(chunk, t, max) <= max) return t;
    if (t.length > chunk.length && editDistance(chunk, t.slice(0, chunk.length), max) <= max) return t;
  }
  return null;
}

/** Every chunk starts at a word start of the folded text (a chunk may run over word ends: `q4km` in `q4_K_M`). */
function wordStartAll(chunks: readonly string[], f: Folded): boolean {
  return chunks.every((c) => [...f.starts].some((s) => f.text.startsWith(c, s)));
}

export interface ModelRankInput {
  id: string;
  name?: string;
  /** Provider, agent, account, alias, description: matched by prefix, word or substring only. */
  extra?: string;
}

/** The tier a row matched at, or null. */
export function modelMatchTier(query: string, row: ModelRankInput): ModelMatchTier | null {
  const q = foldModelKey(query);
  if (q.length === 0) return null;
  const chunks = words(query);
  const id = foldWithMap(row.id);
  const name = foldWithMap(row.name ?? '');
  const extra = foldWithMap(row.extra ?? '');
  const tail = foldModelKey(row.id.slice(row.id.lastIndexOf('/') + 1));
  if (id.text === q || name.text === q) return 'exact';
  if (id.text.startsWith(q) || name.text.startsWith(q) || tail.startsWith(q)) return 'prefix';
  if (wordStartAll(chunks, foldWithMap(`${row.id} ${row.name ?? ''} ${row.extra ?? ''}`))) return 'word';
  if (id.text.includes(q) || name.text.includes(q) || extra.text.includes(q)) return 'substring';
  if (tightSubseq(q, id.text) || tightSubseq(q, name.text)) return 'fuzzy';
  const tokens = [...words(row.id), ...words(row.name ?? '')];
  if (chunks.some((c) => typoBudget(c) > 0) && chunks.every((c) => typoWord(c, tokens) !== null || tokens.some((t) => t.startsWith(c)))) return 'typo';
  return null;
}

/**
 * Null when nothing matches. Zero when the query is empty (every row matches, order unchanged).
 * Higher is better; compare with `b - a`.
 */
export function modelQueryRank(query: string, row: ModelRankInput): number | null {
  const qFold = foldModelKey(query.trim());
  if (qFold.length === 0) return 0;
  const tier = modelMatchTier(query, row);
  if (tier === null) return null;
  const idFold = foldModelKey(row.id);
  let shared = 0;
  const limit = Math.min(qFold.length, idFold.length, 99);
  while (shared < limit && qFold[shared] === idFold[shared]) shared += 1;
  const tailFold = foldModelKey(row.id.slice(row.id.lastIndexOf('/') + 1));
  const idHit = idFold.includes(qFold) || tailFold.startsWith(qFold) || subseqAt(qFold, idFold) !== null ? 1 : 0;
  return MODEL_MATCH[tier] * 1_000_000 + idHit * 100_000 + shared * 1_000 + (999 - Math.min(999, idFold.length));
}

/**
 * Ranks rows by `rank`, best first; rows with equal rank keep their order. `prefer` lifts pinned and recent ids within the same tier.
 */
export function rankModels<T>(rows: readonly T[], query: string, input: (row: T) => ModelRankInput, prefer?: (row: T) => number): T[] {
  if (foldModelKey(query).length === 0) return [...rows];
  const scored: Array<{ row: T; rank: number; i: number }> = [];
  rows.forEach((row, i) => {
    const rank = modelQueryRank(query, input(row));
    if (rank === null) return;
    // `prefer` (0–9) moves a row up inside its tier only: a tier is a million wide.
    scored.push({ row, rank: rank + (prefer ? Math.min(9, prefer(row)) * 100_000 : 0), i });
  });
  return scored.sort((a, b) => b.rank - a.rank || a.i - b.i).map((s) => s.row);
}

/** Merge [start, length] ranges that touch. */
function merge(ranges: Array<[number, number]>): Array<[number, number]> {
  const sorted = ranges.filter(([, l]) => l > 0).sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [s, l] of sorted) {
    const last = out[out.length - 1];
    if (last && s <= last[0] + last[1]) last[1] = Math.max(last[1], s + l - last[0]);
    else out.push([s, l]);
  }
  return out;
}

/** Folded positions → [start, length] ranges of the original text (separators between matched letters are not marked). */
function toRanges(f: Folded, positions: readonly number[]): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  for (const p of positions) {
    const o = f.from[p];
    if (o === undefined) continue;
    const last = out[out.length - 1];
    if (last && last[0] + last[1] === o) last[1] += 1;
    else out.push([o, 1]);
  }
  return out;
}

const span = (start: number, len: number): number[] => Array.from({ length: len }, (_, k) => start + k);

/**
 * Which letters of `text` (a shown name or id) the query matched, as [start, length] ranges for a highlight. Empty when the query
 * matched elsewhere (the provider, the description) or not at all.
 */
export function modelMatchMarks(query: string, text: string): Array<[number, number]> {
  const q = foldModelKey(query);
  if (q.length === 0 || text.length === 0) return [];
  const f = foldWithMap(text);
  // The whole query in one piece, at a word start when there is one.
  const starts = [...f.starts].filter((s) => f.text.startsWith(q, s));
  const whole = starts[0] ?? f.text.indexOf(q);
  if (whole !== -1) return merge(toRanges(f, span(whole, q.length)));
  // Each typed word on its own (word start first, then anywhere, then a typo'd word).
  const chunks = words(query);
  const tokens = words(text);
  const marks: Array<[number, number]> = [];
  let all = chunks.length > 0;
  for (const c of chunks) {
    const at = [...f.starts].find((s) => f.text.startsWith(c, s)) ?? (f.text.includes(c) ? f.text.indexOf(c) : -1);
    if (at !== -1) { marks.push(...toRanges(f, span(at, c.length))); continue; }
    const t = typoWord(c, tokens);
    if (t) {
      const ti = text.toLowerCase().indexOf(t);
      if (ti !== -1) { marks.push([ti, t.length]); continue; }
    }
    all = false;
  }
  if (all && marks.length > 0) return merge(marks);
  // Letters in order, close together.
  const sub = tightSubseq(q, f.text);
  return sub ? merge(toRanges(f, sub)) : [];
}

/**
 * IDX-1370: a model name in at most `max` characters for a chip or a phone row, never losing what tells long names apart. The org path
 * goes first (`hf.co/acme/orchid-32b-GGUF:Q5_K_M` → `orchid-32b-GGUF:Q5_K_M`); if it is still too long the MIDDLE goes and the tag
 * after the last `:` (or the last 8 letters) stays: `orchid-c…GGUF:Q5_K_M`.
 */
export function compactModelName(name: string, max: number): string {
  const slash = name.lastIndexOf('/');
  const base = slash > 0 && slash < name.length - 1 && !/\s/.test(name) ? name.slice(slash + 1) : name;
  if (base.length <= max) return base;
  const colon = base.lastIndexOf(':');
  const tailLen = Math.min(colon > 0 ? base.length - colon : 8, Math.max(4, max - 6));
  const head = Math.max(3, max - 1 - tailLen);
  return `${base.slice(0, head)}…${base.slice(base.length - tailLen)}`;
}
