/**
 * IDX-539: frecency ("frequent + recent"). IDX remembers how often and how lately you open each project, chat, file and browser
 * page, on this Mac only, and (behind Settings ▸ Data and about ▸ Labs ▸ Frecency) uses it to order lists that already exist: ⌘K results, Go to
 * project, the New chat "In:" row. Ids, file paths and page addresses without query or fragment; never a title, prompt or content.
 * Off (the default) records nothing and changes no order; moving the switch Off never deletes what was saved (Forget does).
 * One new file (not config.ts) so parallel work does not collide. Browser-safe: no node built-ins.
 */
export const FRECENCY = {
  /** The Labs row (`LABS.features`); its words live there. */
  labId: 'nav.frecency',
  kinds: ['project', 'chat', 'file', 'url'] as const,
  /** A score halves after this many days without an open (each open adds 1 to the decayed score). */
  halfLifeDays: 14,
  /** Rows kept per kind: the lowest decayed scores go first. */
  maxRowsPerKind: 1000,
  /** Pruning runs when a kind is this far over the cap (so it is not done on every open). */
  pruneSlack: 50,
  /** Two opens of the same thing closer than this count once (a re-render or a double event is not two opens). */
  minGapMs: 3000,
  keyMaxChars: 1024,
  /** How many scores one `frecency.scores` call returns at most. */
  scoresMax: 500,
  /** Ranking: with a query the boost is `perDoubling * log2(1 + score)`, capped; a typed match still beats a mere habit. */
  rank: { perDoubling: 1.5, maxBoost: 6 },
  copy: {
    detail: (n: number) => (n === 0 ? 'Nothing remembered yet.' : n === 1 ? '1 thing remembered on this Mac.' : `${n.toLocaleString('en-US')} things remembered on this Mac.`),
    forget: 'Forget what it has seen',
    forgetConfirm: 'Press again to forget everything',
    forgotten: 'Frecency history cleared',
  },
} as const;
export type FrecencyKind = (typeof FRECENCY.kinds)[number];

/** The decayed score now: `score` was true at `lastTs`. */
export function frecencyNow(score: number, lastTs: number, now: number): number {
  const halfMs = FRECENCY.halfLifeDays * 86_400_000;
  return score * 2 ** (-Math.max(0, now - lastTs) / halfMs);
}

/** A page address as it is remembered: scheme + host + path for http(s); anything else (file:, data:, about:) is not remembered. */
export function frecencyUrlKey(url: string): string | null {
  try {
    const u = new URL(url);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    return `${u.origin}${u.pathname}`.slice(0, FRECENCY.keyMaxChars);
  } catch { return null; }
}
