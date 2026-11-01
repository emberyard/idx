import { execFileSync } from 'node:child_process';
import { DEV_MARKER, type BuildFlavor } from '@idx/protocol/config';

/** Short commit and commit time (ms) for the dev-flavor badge. Prod never asks git. */
export interface DevCommit { short: string; at: number }

/** Pure parse of `git rev-parse HEAD` and `git log -1 --format=%ct`. */
export function parseDevCommit(rev: string, unixSeconds: string): DevCommit | null {
  const full = rev.trim();
  const sec = Number(unixSeconds.trim());
  if (!/^[0-9a-f]+$/i.test(full) || full.length < DEV_MARKER.shortChars) return null;
  if (!Number.isFinite(sec) || sec <= 0) return null;
  return { short: full.slice(0, DEV_MARKER.shortChars), at: sec * DEV_MARKER.secondMs };
}

export function loadDevCommit(flavor: BuildFlavor, cwd = process.cwd()): DevCommit | null {
  if (flavor !== 'dev') return null;
  try {
    const rev = execFileSync('git', ['rev-parse', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    const sec = execFileSync('git', ['log', '-1', '--format=%ct', 'HEAD'], { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
    return parseDevCommit(rev, sec);
  } catch {
    return null;
  }
}
