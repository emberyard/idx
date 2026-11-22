/**
 * IDX-1334: a desktop-started host that has lost its desktop does not run on forever.
 *
 * Rule: the host stops itself when (a) another process now owns host.json (an older build started a second host here), at once; or
 * (b) it is orphaned (its parent, the desktop, is gone) AND no full-token connection has been open for `graceMs`. A full-token connection is
 * the app's own: a relaunched desktop that adopted it, or the phone gateway relaying a paired phone, so those keep it. An agent's scoped
 * connection never does: an agent must not keep a host alive. A headless host is never watched (it has no desktop by design).
 * Why: an orphan holds idx.db; a rollback to an older build would otherwise start a second host on the same database.
 */
export interface OrphanWatchDeps {
  intervalMs: number;
  graceMs: number;
  /** The parent pid now, and the one at start (the desktop). */
  ppid(): number;
  startPpid: number;
  fullClients(): number;
  /** The pid host.json names now (null: missing or unreadable). */
  lockPid(): number | null;
  selfPid: number;
  now(): number;
  log(message: string): void;
  /** Close the host (the database cleanly) and exit. Called once. */
  stop(reason: string): void;
}

export function orphanReason(d: Pick<OrphanWatchDeps, 'ppid' | 'startPpid' | 'fullClients' | 'lockPid' | 'selfPid' | 'graceMs'>, alone: { since: number | null }, now: number): string | null {
  const owner = d.lockPid();
  if (owner !== null && owner !== d.selfPid) return `host.json now names pid ${owner}; another host owns this data folder`;
  const orphaned = d.ppid() !== d.startPpid;
  if (!orphaned || d.fullClients() > 0) { alone.since = null; return null; }
  alone.since ??= now;
  return now - alone.since >= d.graceMs ? `the desktop is gone and no app connection for ${Math.round(d.graceMs / 1000)} s` : null;
}

export function startOrphanWatch(d: OrphanWatchDeps): () => void {
  const alone = { since: null as number | null };
  let done = false;
  const timer = setInterval(() => {
    if (done) return;
    const why = orphanReason(d, alone, d.now());
    if (!why) return;
    done = true;
    clearInterval(timer);
    d.log(`stopping: ${why}`);
    d.stop(why);
  }, d.intervalMs);
  timer.unref?.();
  return () => { done = true; clearInterval(timer); };
}
