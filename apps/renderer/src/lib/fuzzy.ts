/** Subsequence fuzzy score; null when not a match. Higher is better. */
export function fuzzyScore(query: string, text: string): number | null {
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  if (!q) return 0;
  let score = 0;
  let ti = 0;
  let prev = -2;
  for (const ch of q) {
    const i = t.indexOf(ch, ti);
    if (i === -1) return null;
    score += 1;
    if (i === 0) score += 10;
    else if (/[\s/._-]/.test(t[i - 1] ?? '')) score += 8;
    if (i === prev + 1) score += 5;
    score -= (i - ti) * 0.1;
    prev = i;
    ti = i + 1;
  }
  return score;
}
