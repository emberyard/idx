// IDX-1854: a scheduled update must never sit forever. launchd (StartInterval) does not start a second copy while the first is
// still running, so ONE call that never returns (a `git fetch` on a network that dropped mid-transfer has no default time limit)
// silently stops the whole schedule until someone runs it by hand. Every wait here has a limit, and a lock whose holder has run
// far longer than any real run is taken over.

export const LIMITS = {
  /** `git fetch` (network): the call is killed after this, and git itself gives up on a connection slower than the floor below. */
  fetchMs: 2 * 60_000,
  /** Any other git call (local). */
  gitMs: 60_000,
  /** One build / install step (through the heavy-job gate, which may queue). */
  stepMs: 45 * 60_000,
  /** A lock whose holder is older than this is a hung run: ended and taken over. A real run (queue + build + install) is well under it. */
  lockStaleMs: 90 * 60_000,
  /** Git's own stall guard: below this many bytes/s for this many seconds the transfer is abandoned. */
  lowSpeedBytes: 1000,
  lowSpeedSeconds: 30,
  /** ticket 1863: the launchd job's output file is cut back to this many bytes at the start of a run. */
  launchdLogBytes: 2 * 1024 * 1024,
};

/** git arguments that make a network call give up on a stalled connection. */
export function gitNetworkArgs() {
  return ['-c', `http.lowSpeedLimit=${LIMITS.lowSpeedBytes}`, '-c', `http.lowSpeedTime=${LIMITS.lowSpeedSeconds}`];
}

/** Whether the process holding the lock is the updater (checked on its command line) and so safe to end. */
export function isUpdaterCommand(args) {
  return /scripts\/nightly\/update\.mjs/.test(String(args ?? ''));
}

/**
 * What a run does with a lock it found. `alive` = the pid answers; `startedAt` = when the holder took it (ms, null when an older
 * lock has no stamp: its folder time stands in, passed by the caller).
 * - `take`: the holder is gone: the lock is stale.
 * - `wait`: a live, recent run: this one exits.
 * - `end-hung`: alive far past a real run's length and it is the updater: end it, then take the lock.
 * - `wait` also for a live holder that is not the updater (a reused pid): never end a process we cannot name.
 */
export function lockDecision({ alive, startedAt, now, holderArgs }) {
  if (!alive) return 'take';
  if (startedAt === null || now - startedAt < LIMITS.lockStaleMs) return 'wait';
  return isUpdaterCommand(holderArgs) ? 'end-hung' : 'take';
}
