// IDX-774: live coverage and the nightly run refuse to start when the Mac is already busy.
import { execFileSync } from 'node:child_process';

/** The 1-minute load average from `uptime`, or null if it cannot be read. */
export function loadAverage() {
  let out = '';
  try { out = execFileSync('uptime', { encoding: 'utf8' }); } catch { return null; }
  const m = /load averages?: ([\d.]+)/.exec(out);
  return m ? Number(m[1]) : null;
}

/**
 * Exit 2 when the 1-minute load is above `max` (default 8). Prints why on stderr.
 * Returns the load when it is fine.
 */
export function refuseIfBusy(max = 8) {
  const n = loadAverage();
  if (n == null) {
    console.error('[load] refusing: `uptime` did not report a load average');
    process.exit(2);
  }
  if (n > max) {
    console.error(`[load] refusing: uptime load ${n} > ${max} (the Mac is already busy; hidden live suites wait)`);
    process.exit(2);
  }
  return n;
}
