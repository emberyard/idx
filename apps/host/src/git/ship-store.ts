import type { Db } from '../db/database.js';

/**
 * IDX-1166 lane C: what shipping a chat has done (table `ship_state`, migration v55): the commits it made, its last push and pull request,
 * how many times a failure was sent to the agent, and the guard on the agent's own pushes. One row per chat, made on first use.
 * Nothing here runs git or gh.
 */

export interface ShipRow {
  sessionId: string;
  branch: string | null;
  lastSha: string | null;
  /** The shas this chat committed, newest last. */
  commits: string[];
  pushedAt: number | null;
  prNumber: number | null;
  prUrl: string | null;
  base: string | null;
  fixSends: number;
  fixSentAt: number | null;
  shipHold: boolean;
  /** The PR and checks as last polled, as JSON (`{ pr, checks, unavailable? }`). */
  lastChecksJson: string | null;
  /** The head commit a "checks failing" notice was already sent for. */
  notifiedSha: string | null;
}

interface Raw {
  session_id: string; branch: string | null; last_sha: string | null; commits_json: string; pushed_at: number | null; pr_number: number | null; pr_url: string | null;
  base: string | null; fix_sends: number; fix_sent_at: number | null; ship_hold: number; last_checks_json: string | null; notified_sha: string | null;
}

const COLUMN: Record<keyof Omit<ShipRow, 'sessionId'>, string> = {
  branch: 'branch', lastSha: 'last_sha', commits: 'commits_json', pushedAt: 'pushed_at', prNumber: 'pr_number', prUrl: 'pr_url', base: 'base',
  fixSends: 'fix_sends', fixSentAt: 'fix_sent_at', shipHold: 'ship_hold', lastChecksJson: 'last_checks_json', notifiedSha: 'notified_sha',
};

function toRow(r: Raw): ShipRow {
  let commits: string[] = [];
  try { const v: unknown = JSON.parse(r.commits_json); if (Array.isArray(v)) commits = v.filter((x): x is string => typeof x === 'string'); } catch { /* an unreadable list is an empty one */ }
  return {
    sessionId: r.session_id, branch: r.branch, lastSha: r.last_sha, commits, pushedAt: r.pushed_at, prNumber: r.pr_number, prUrl: r.pr_url, base: r.base,
    fixSends: r.fix_sends, fixSentAt: r.fix_sent_at, shipHold: r.ship_hold === 1, lastChecksJson: r.last_checks_json, notifiedSha: r.notified_sha,
  };
}

export class ShipStore {
  constructor(private readonly db: Db) {}

  get(sessionId: string): ShipRow | undefined {
    const r = this.db.prepare('SELECT * FROM ship_state WHERE session_id = ?').get(sessionId) as Raw | undefined;
    return r ? toRow(r) : undefined;
  }

  /** The guard on the agent's own push and PR writes, read on every request: false when there is no row. */
  held(sessionId: string): boolean {
    const r = this.db.prepare('SELECT ship_hold FROM ship_state WHERE session_id = ?').get(sessionId) as { ship_hold: number } | undefined;
    return r?.ship_hold === 1;
  }

  /** Set some fields, making the row if it is not there. Only the fields named are written. */
  set(sessionId: string, patch: Partial<Omit<ShipRow, 'sessionId'>>): ShipRow {
    this.db.prepare('INSERT OR IGNORE INTO ship_state (session_id) VALUES (?)').run(sessionId);
    const keys = (Object.keys(patch) as Array<keyof typeof patch>).filter((k) => patch[k] !== undefined || k in patch);
    if (keys.length > 0) {
      const sets = keys.map((k) => `${COLUMN[k]} = ?`).join(', ');
      const values = keys.map((k) => {
        const v = patch[k];
        if (k === 'commits') return JSON.stringify(v ?? []);
        if (k === 'shipHold') return v === true ? 1 : 0;
        return (v ?? null) as string | number | null;
      });
      this.db.prepare(`UPDATE ship_state SET ${sets} WHERE session_id = ?`).run(...values, sessionId);
    }
    return this.get(sessionId)!;
  }

  /** Rows of chats with an open PR the poller should look at again after a restart. */
  withPr(): ShipRow[] {
    return (this.db.prepare('SELECT * FROM ship_state WHERE pr_number IS NOT NULL').all() as Raw[]).map(toRow);
  }

  remove(sessionId: string): void {
    this.db.prepare('DELETE FROM ship_state WHERE session_id = ?').run(sessionId);
  }
}
