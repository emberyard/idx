import { LESSONS } from './config.js';

/**
 * IDX-522: the rules behind the lessons ledger, in plain TypeScript. No model, no network, nothing leaves the Mac.
 *  - `rankLessons`: BM25-style ranked search over title, text (what went wrong + what fixed it) and tags, with a bounded recency boost.
 *  - `findContradictions`: older lessons that look like the same subject but say the opposite (shared subject words + opposite or negated fix).
 *  - `formatLessonsContext`: the text "Copy as context" puts in the message box.
 * Every number and word list is in `LESSONS` (config.ts).
 */

export type LessonStatusName = (typeof LESSONS.statuses)[number];

/** The few fields these functions read (a `Lesson` from the schemas fits). */
export interface LessonDoc {
  id: string;
  title: string;
  symptom: string;
  fix: string;
  tags: readonly string[];
  status: LessonStatusName;
  createdAt: number;
}

/** A light stemmer: plural s, ies, ing, ed, then a trailing e, so "enable / enabled / enabling" and "use / used / uses" meet. */
export function stem(word: string): string {
  let t = word;
  if (t.length > 4 && t.endsWith('ies')) t = `${t.slice(0, -3)}y`;
  else if (t.length > 3 && t.endsWith('s') && !t.endsWith('ss') && !t.endsWith('us') && !t.endsWith('is')) t = t.slice(0, -1);
  if (t.length > 4 && t.endsWith('ing')) t = t.slice(0, -3);
  else if (t.length > 3 && t.endsWith('ed')) t = t.slice(0, -2);
  if (t.length >= 3 && t.endsWith('e')) t = t.slice(0, -1);
  return t;
}

/** Lower-case words (letters and digits), contractions opened ("don't" = "do not"), each stemmed. Stop words are kept here. */
export function tokens(text: string): string[] {
  const t = text.toLowerCase()
    .replace(/\bcan['’]t\b/g, 'cannot')
    .replace(/\bwon['’]t\b/g, 'will not')
    .replace(/n['’]t\b/g, ' not')
    .replace(/['’]/g, '');
  return t.split(/[^\p{L}\p{N}]+/u).filter(Boolean).map(stem);
}

const R = LESSONS.rank;
const C = LESSONS.contradiction;
const STOP = new Set(R.stopwords.map((w) => stem(w)));
const NEG = new Set(C.negations.map((w) => stem(w)));
const OPP: ReadonlyArray<readonly [string, string]> = C.opposites.map(([a, b]) => [stem(a), stem(b)] as const);
const OPP_WORDS = new Set(OPP.flat());

const content = (words: readonly string[]): string[] => words.filter((w) => !STOP.has(w));

/** The words a search looks for: stop words dropped (unless nothing else is left), repeats dropped, capped. */
export function queryTerms(query: string): string[] {
  const all = tokens(query);
  const kept = content(all);
  return [...new Set(kept.length > 0 ? kept : all)].slice(0, LESSONS.limits.queryWords);
}

const count = (words: readonly string[]): Map<string, number> => {
  const m = new Map<string, number>();
  for (const w of words) m.set(w, (m.get(w) ?? 0) + 1);
  return m;
};

interface Indexed<T> { item: T; title: Map<string, number>; text: Map<string, number>; tags: Map<string, number>; len: number }

const statusRank = (s: LessonStatusName): number => LESSONS.statuses.indexOf(s);
/** The order of an empty search: active first, then disputed, superseded, false; newest first inside a status. */
export const byStatusThenNewest = (a: LessonDoc, b: LessonDoc): number =>
  statusRank(a.status) - statusRank(b.status) || b.createdAt - a.createdAt || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

export interface Ranked<T> { item: T; score: number }

/** BM25 over the weighted fields. No words typed = the plain order; words typed but none usable = nothing. */
export function rankLessons<T extends LessonDoc>(docs: readonly T[], query: string, now: number): Array<Ranked<T>> {
  if (query.trim() === '') return [...docs].sort(byStatusThenNewest).map((item) => ({ item, score: 0 }));
  const terms = queryTerms(query);
  if (terms.length === 0 || docs.length === 0) return [];
  const idx: Array<Indexed<T>> = docs.map((item) => {
    const title = tokens(item.title);
    const text = tokens(`${item.symptom} ${item.fix}`);
    const tags = item.tags.flatMap((t) => tokens(t));
    return {
      item, title: count(title), text: count(text), tags: count(tags),
      len: R.titleWeight * title.length + R.textWeight * text.length + R.tagWeight * tags.length,
    };
  });
  const avg = Math.max(1, idx.reduce((s, d) => s + d.len, 0) / idx.length);
  const tf = (m: Map<string, number>, term: string): number => {
    let n = m.get(term) ?? 0;
    if (term.length >= R.prefixMinChars) for (const [w, c] of m) if (w !== term && w.startsWith(term)) n += R.prefixWeight * c;
    return n;
  };
  const freq = idx.map((d) => terms.map((t) => R.titleWeight * tf(d.title, t) + R.textWeight * tf(d.text, t) + R.tagWeight * tf(d.tags, t)));
  const idf = terms.map((_, i) => {
    const df = freq.reduce((n, f) => n + (f[i]! > 0 ? 1 : 0), 0);
    return Math.log(1 + (docs.length - df + 0.5) / (df + 0.5));
  });
  const out: Array<Ranked<T>> = [];
  idx.forEach((d, di) => {
    let score = 0;
    terms.forEach((_, i) => {
      const f = freq[di]![i]!;
      if (f > 0) score += idf[i]! * ((f * (R.k1 + 1)) / (f + R.k1 * (1 - R.b + R.b * (d.len / avg))));
    });
    if (score <= 0) return;
    const ageDays = Math.max(0, now - d.item.createdAt) / 86_400_000;
    const recency = 1 + R.recencyWeight * 2 ** (-ageDays / R.recencyHalfLifeDays);
    out.push({ item: d.item, score: score * R.statusFactor[d.item.status] * recency });
  });
  return out.sort((a, b) => b.score - a.score || b.item.createdAt - a.item.createdAt || (a.item.id < b.item.id ? -1 : 1));
}

/* ---------- contradictions ---------- */

export interface ContradictionHit {
  id: string;
  /** How much of the subject they share (0 to 1). */
  score: number;
  /** `words`: a pair from `opposites` (`words` says which); `negation`: one fix says not to and the other does not. */
  kind: 'words' | 'negation';
  words?: [string, string];
}

export interface CandidateLesson { title: string; symptom: string; fix: string; tags?: readonly string[] | undefined }

const subjectOf = (l: CandidateLesson): Set<string> =>
  new Set(content(tokens(`${l.title} ${l.symptom} ${(l.tags ?? []).join(' ')}`)).filter((w) => !NEG.has(w) && !OPP_WORDS.has(w)));
const stanceOf = (l: CandidateLesson): Set<string> => new Set(tokens(`${l.title} ${l.fix}`));
const fixWords = (l: CandidateLesson): Set<string> => new Set(content(tokens(l.fix)).filter((w) => !NEG.has(w) && !OPP_WORDS.has(w)));
const negations = (l: CandidateLesson): number => tokens(l.fix).filter((w) => NEG.has(w)).length;

/**
 * Older lessons that are about the same thing and say the opposite. Only active and disputed lessons are looked at (a superseded or false one
 * is already settled). Best match first, at most `maxCandidates`.
 */
export function findContradictions<T extends CandidateLesson & { id: string; status: LessonStatusName }>(fresh: CandidateLesson, existing: readonly T[]): ContradictionHit[] {
  const subject = subjectOf(fresh);
  if (subject.size === 0) return [];
  const stance = stanceOf(fresh);
  const fix = fixWords(fresh);
  const neg = negations(fresh);
  const hits: ContradictionHit[] = [];
  for (const old of existing) {
    if (old.status !== 'active' && old.status !== 'disputed') continue;
    const other = subjectOf(old);
    let shared = 0;
    for (const w of subject) if (other.has(w)) shared += 1;
    const overlap = shared / Math.min(subject.size, other.size || 1);
    if (shared < C.minSharedSubject || overlap < C.minSubjectOverlap) continue;
    const oldStance = stanceOf(old);
    let found: ContradictionHit | null = null;
    for (const [x, y] of OPP) {
      if (stance.has(x) && !stance.has(y) && oldStance.has(y) && !oldStance.has(x)) { found = { id: old.id, score: overlap, kind: 'words', words: [x, y] }; break; }
      if (stance.has(y) && !stance.has(x) && oldStance.has(x) && !oldStance.has(y)) { found = { id: old.id, score: overlap, kind: 'words', words: [y, x] }; break; }
    }
    if (!found && neg % 2 !== negations(old) % 2) {
      const oldFix = fixWords(old);
      let sharedFix = 0;
      for (const w of fix) if (oldFix.has(w)) sharedFix += 1;
      if (sharedFix >= C.minSharedFix) found = { id: old.id, score: overlap, kind: 'negation' };
    }
    if (found) hits.push(found);
  }
  return hits.sort((a, b) => b.score - a.score || (a.id < b.id ? -1 : 1)).slice(0, C.maxCandidates);
}

/* ---------- Copy as context ---------- */

export interface ContextLesson {
  title: string;
  symptom: string;
  fix: string;
  evidence: ReadonlyArray<{ kind: string; label: string; ref: string }>;
}

const clip = (s: string, n: number): string => {
  const t = s.replace(/\s+\n/g, '\n').trim();
  return t.length <= n ? t : `${t.slice(0, n - 1).trimEnd()}…`;
};

/**
 * The text for the message box: a header line and, for each lesson, its title, the problem, the fix and the names of its evidence. Evidence that
 * is a path, link or commit shows its reference; a message or command output shows only its label (its id means nothing to the agent). Cut at
 * `context.maxChars` on a lesson boundary. Empty when there is no lesson.
 */
export function formatLessonsContext(lessons: readonly ContextLesson[], copy: { header: string; problem: string; fix: string; evidence: string }): string {
  if (lessons.length === 0) return '';
  const X = LESSONS.context;
  let out = copy.header;
  for (const l of lessons) {
    const ev = l.evidence.map((e) => (e.kind === 'file' || e.kind === 'link' || e.kind === 'commit' ? `${e.label} (${e.ref})` : e.label)).join('; ');
    const block = [`\n\n- ${clip(l.title, LESSONS.limits.title)}`, `  ${copy.problem} ${clip(l.symptom, X.symptomChars).replace(/\n/g, '\n  ')}`, `  ${copy.fix} ${clip(l.fix, X.fixChars).replace(/\n/g, '\n  ')}`, ...(ev ? [`  ${copy.evidence} ${ev}`] : [])].join('\n');
    if (out.length + block.length > X.maxChars && out !== copy.header) break;
    out += block;
  }
  return out;
}
