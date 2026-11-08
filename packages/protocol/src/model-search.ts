/**
 * Model id search (IDX-1125). Punctuation is ignored (dots, dashes, slashes, spaces).
 * A higher tier always beats a lower one: exact id, then prefix, then a word match, then a subsequence.
 * The name and any extra text (provider, capability) can match too; an id match of the same tier wins.
 */

export const MODEL_MATCH = { exact: 4, prefix: 3, word: 2, sub: 1 } as const;

/** Letters and digits only, lower case. */
export function foldModelKey(text: string): string {
  return text.toLowerCase().replace(/[^a-z0-9]+/g, '');
}

function isSubseq(query: string, text: string): boolean {
  let i = 0;
  for (const ch of text) {
    if (ch === query[i]) i += 1;
    if (i === query.length) return true;
  }
  return query.length === 0;
}

function wordMatch(query: string, blob: string): boolean {
  const chunks = query.toLowerCase().split(/[^a-z0-9]+/).filter((c) => c.length > 0);
  if (chunks.length === 0) return false;
  const segments = blob.toLowerCase().split(/[^a-z0-9]+/).filter((s) => s.length > 0);
  return chunks.every((c) => segments.some((s) => s.startsWith(c)));
}

export interface ModelRankInput {
  id: string;
  name?: string;
  extra?: string;
}

/**
 * Null when nothing matches. Zero when the query is empty (every row matches, order unchanged).
 * Within a tier, a longer shared prefix of the folded id ranks first.
 */
export function modelQueryRank(query: string, row: ModelRankInput): number | null {
  const q = query.trim();
  if (q.length === 0) return 0;
  const qFold = foldModelKey(q);
  if (qFold.length === 0) return 0;
  const idFold = foldModelKey(row.id);
  const name = row.name ?? '';
  const nameFold = foldModelKey(name);
  const extra = row.extra ?? '';
  const extraFold = foldModelKey(extra);
  const blob = `${row.id} ${name} ${extra}`;
  let tier = 0;
  if (idFold === qFold) tier = MODEL_MATCH.exact;
  else if (idFold.startsWith(qFold)) tier = MODEL_MATCH.prefix;
  else if (nameFold === qFold || nameFold.startsWith(qFold)) tier = MODEL_MATCH.prefix;
  else if (wordMatch(q, blob)) tier = MODEL_MATCH.word;
  else if (isSubseq(qFold, idFold) || isSubseq(qFold, nameFold) || isSubseq(qFold, extraFold)) tier = MODEL_MATCH.sub;
  else return null;
  let shared = 0;
  const limit = Math.min(qFold.length, idFold.length);
  while (shared < limit && qFold[shared] === idFold[shared]) shared += 1;
  // Id hits outrank a name-only hit of the same tier (the id shared prefix is zero then).
  const idHit = idFold === qFold || idFold.startsWith(qFold) || isSubseq(qFold, idFold) ? 1 : 0;
  return tier * 1_000_000 + idHit * 10_000 + shared;
}
