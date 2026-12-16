import { RENDERER } from '#config';

/** Subsequence fuzzy match: the score (higher is better) and the index of every matched character in `text`; null when not a match. */
export function fuzzyMatch(query: string, text: string): { score: number; at: number[] } | null {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  const w = RENDERER.fuzzy;
  if (!q) return { score: 0, at: [] };
  let score = 0;
  let ti = 0;
  let prev = -2;
  const at: number[] = [];
  for (const ch of q) {
    const i = t.indexOf(ch, ti);
    if (i === -1) return null;
    at.push(i);
    score += 1;
    if (i === 0) score += w.prefixBonus;
    else if (/[\s/._-]/.test(t[i - 1] ?? '')) score += w.wordStartBonus;
    if (i === prev + 1) score += w.consecutiveBonus;
    score -= (i - ti) * w.gapPenalty;
    prev = i;
    ti = i + 1;
  }
  return { score, at };
}

/** Subsequence fuzzy score; null when not a match. Higher is better. */
export function fuzzyScore(query: string, text: string): number | null {
  return fuzzyMatch(query, text)?.score ?? null;
}
