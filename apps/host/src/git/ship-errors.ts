import { REVIEW, SHIP_HOST } from '@idx/protocol/config-review';
import { ShipNotAllowed } from './git-allow.js';
import type { RunResult } from './git-run.js';
import { conflict, invalid } from '../errors.js';

/**
 * IDX-1166 lane C: turn a failed git or gh run into the plain words the spec gives (5.4). Nothing here decides whether to run anything;
 * it only names what went wrong. gh's own error is shown only as its first `errorChars` characters.
 */

const low = (r: RunResult): string => `${r.stderr}\n${r.stdout}`.toLowerCase();
const has = (text: string, words: readonly string[]): boolean => words.some((w) => text.includes(w));

export type GhFailure = 'missing' | 'signed-out' | 'not-github' | 'network' | 'other';

export function ghFailure(r: RunResult): GhFailure {
  if (r.missing) return 'missing';
  const t = low(r);
  // gh's "not a GitHub host" text itself mentions `gh auth login`, so it is looked for first.
  if (has(t, SHIP_HOST.ghNoGithub)) return 'not-github';
  if (has(t, SHIP_HOST.ghSignedOut)) return 'signed-out';
  if (r.timedOut || has(t, SHIP_HOST.netWords)) return 'network';
  return 'other';
}

/** The words for a failed gh run. Never starts a sign-in: it only says how to. */
export function ghWords(r: RunResult): string {
  switch (ghFailure(r)) {
    case 'missing': return REVIEW.copy.ship.ghMissing;
    case 'signed-out': return REVIEW.copy.ship.ghSignedOut;
    case 'not-github': return SHIP_HOST.copy.onlyGithub;
    case 'network': return SHIP_HOST.copy.noNetwork;
    default: return REVIEW.copy.ship.ghError(r.stderr.trim() || r.stdout.trim() || 'gh failed');
  }
}

/** The words for a failed push. */
export function pushWords(r: RunResult): string {
  const t = low(r);
  if (has(t, SHIP_HOST.rejectedWords)) return REVIEW.copy.ship.rejected;
  if (r.timedOut || has(t, SHIP_HOST.netWords)) return SHIP_HOST.copy.noNetwork;
  return REVIEW.copy.ship.ghError(r.stderr.trim() || r.stdout.trim() || 'git push failed');
}

export const lastLines = (text: string, n: number): string => text.replace(/\s+$/, '').split('\n').slice(-n).join('\n');

/** A refusal from the allow-list becomes an invalid-params answer in plain words: the command never started. */
export function notAllowed(e: unknown): never {
  if (e instanceof ShipNotAllowed) throw invalid(SHIP_HOST.copy.notAllowed(e.message));
  throw e;
}

export { conflict };
