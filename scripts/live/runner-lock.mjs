// One live:affected runner on this Mac. The lock is a directory under the live base
// (same place as the slot dirs). mkdir is the claim. A lock whose owner pid is dead, or whose
// pid was reused by a process that is not the runner, is stale.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const DEFAULT_LIVE_BASE = '/private/tmp/idx-live-slots';
const GRACE_MS = 5000;

export function liveBase(env = process.env) {
  return env.IDX_LIVE_STATE_DIR || DEFAULT_LIVE_BASE;
}

export function runnerDir(base) {
  return join(base, 'runner');
}

export function readRunnerOwner(dir) {
  try {
    const text = readFileSync(join(dir, 'owner'), 'utf8').trim();
    const pid = Number(text.split(/\s+/)[0]);
    if (!Number.isInteger(pid) || pid <= 0) return null;
    return { pid, text };
  } catch {
    return null;
  }
}

function youngClaim(dir, now) {
  try {
    return now - statSync(dir).mtimeMs < GRACE_MS && !readRunnerOwner(dir);
  } catch {
    return false;
  }
}

/** Remove the runner dir when its owner is dead. A dir with no owner file yet is left for 5 s. Returns the live owner, or null. */
export function reapStaleRunner(base, isAlive, now = Date.now()) {
  const dir = runnerDir(base);
  if (!existsSync(dir)) return null;
  if (youngClaim(dir, now)) return { pid: 0, pending: true };
  const owner = readRunnerOwner(dir);
  if (owner && isAlive(owner.pid)) return owner;
  rmSync(dir, { recursive: true, force: true });
  return null;
}

/**
 * Take the runner lock for `pid`. When `queue` is false and a live owner holds it, return { ok: false, pid }.
 * When `queue` is true, wait until the lock can be taken.
 */
export async function acquireRunner({ base, pid, queue = false, isAlive, sleep, now = Date.now }) {
  mkdirSync(base, { recursive: true });
  const dir = runnerDir(base);
  for (;;) {
    const held = reapStaleRunner(base, isAlive, now());
    if (held?.pending) {
      if (!queue) return { ok: false, pid: 0, pending: true };
      await sleep(400);
      continue;
    }
    if (!held) {
      try {
        mkdirSync(dir);
        writeFileSync(join(dir, 'owner'), `${pid}\n`);
        return { ok: true };
      } catch (err) {
        if (err?.code !== 'EEXIST') throw err;
        continue;
      }
    }
    if (!queue) return { ok: false, pid: held.pid };
    await sleep(400);
  }
}

export function releaseRunner(base, pid) {
  const dir = runnerDir(base);
  const owner = readRunnerOwner(dir);
  if (owner && owner.pid === pid) rmSync(dir, { recursive: true, force: true });
}

const RUNNER_CMD = /select-suites|live:affected|batch-affected|live:batch|land\.mjs/;

export function commandOwnsRunner(command) {
  return RUNNER_CMD.test(String(command ?? ''));
}

function commandOfPid(pid) {
  try {
    return execFileSync('ps', ['-o', 'command=', '-p', String(pid)], { encoding: 'utf8' });
  } catch {
    return '';
  }
}

/** Alive only when the pid exists and its command is the live runner. A reused pid (sleep, another tool) is dead. */
export function pidAlive(pid, deps = {}) {
  const kill = deps.kill ?? process.kill;
  const commandOf = deps.commandOf ?? commandOfPid;
  try {
    kill(pid, 0);
  } catch {
    return false;
  }
  return commandOwnsRunner(commandOf(pid));
}
