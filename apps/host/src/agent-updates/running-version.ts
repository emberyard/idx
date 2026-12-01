import { compareVersions } from './agent-updates-service.js';

/**
 * IDX-1567: which CLI version a running chat process started with, against what is installed now. Pure. The host reads an agent's installed
 * version only on its own checks (not on the send path), so a chat that starts between two reads is known only when no change happened in
 * between; otherwise it is "unknown" (null), never a guess.
 */

/** A read that showed a different version than the one before it. `prevReadAt` = the last read that still showed the old version. */
export interface VersionChange { version: string; seenAt: number; prevReadAt: number }
export interface VersionTrail { changes: VersionChange[]; lastReadAt: number }
export interface StartedWith { version: string; at: number }
export interface RunningVersionState { started: string | null; newer: string | null }

const MAX_CHANGES = 8;

/** The trail after a read of `version` at `at`. */
export function trailAfterRead(trail: VersionTrail | undefined, version: string, at: number): VersionTrail {
  const last = trail?.changes[trail.changes.length - 1];
  if (!trail || !last) return { changes: [{ version, seenAt: at, prevReadAt: at }], lastReadAt: at };
  if (last.version === version) return { changes: trail.changes, lastReadAt: at };
  return { changes: [...trail.changes, { version, seenAt: at, prevReadAt: trail.lastReadAt }].slice(-MAX_CHANGES), lastReadAt: at };
}

export const currentVersion = (trail: VersionTrail | undefined): string | undefined => trail?.changes[trail.changes.length - 1]?.version;

/** `started` = what the host read when the process started. `newer` = the installed version when it is newer than that; both null when unknown. */
export function runningVersionState(trail: VersionTrail | undefined, started: StartedWith | undefined): RunningVersionState {
  const unknown: RunningVersionState = { started: null, newer: null };
  if (!trail || !started) return unknown;
  let i = -1;
  trail.changes.forEach((c, n) => { if (c.version === started.version) i = n; });
  if (i < 0) return unknown;
  const next = trail.changes[i + 1];
  if (!next) return { started: started.version, newer: null };
  // The version moved after the last read that still showed this one: a process started since then may be on either.
  if (started.at > next.prevReadAt) return unknown;
  const now = currentVersion(trail)!;
  return { started: started.version, newer: compareVersions(now, started.version) > 0 ? now : null };
}
