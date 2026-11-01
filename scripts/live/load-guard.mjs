// IDX-774: record-coverage and the nightly run refuse to start when the Mac is already busy.
// IDX-776: before a suite starts, wait while the 1-minute load average is above the cap.
// If it stays above 3x the cap for 60 s, stop launching. Callers leave suites
// that already started running.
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

export const LOAD_ABORT = 'LOAD_ABORT';

export function maxLoad(env = process.env) {
  const raw = String(env.LIVE_MAX_LOAD ?? '').trim() || '12';
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) throw new Error(`LIVE_MAX_LOAD must be a positive number, got '${raw}'`);
  return n;
}

/**
 * Resolves when load1 <= max. Throws LOAD_ABORT when load1 stays above 3x max for 60 s.
 * `load` returns the 1-minute load average. `now` returns ms. `sleep` waits ms.
 */
export async function waitForLoad({ max, load, sleep, now, onWait }) {
  const hot = max * 3;
  let hotSince = null;
  for (;;) {
    const load1 = Number(await load());
    if (load1 <= max) return load1;
    const t = now();
    if (load1 > hot) {
      if (hotSince == null) hotSince = t;
      if (t - hotSince >= 60_000) {
        const err = new Error(
          `LOAD TOO HIGH: 1-minute load ${load1} stayed above ${hot} (3x LIVE_MAX_LOAD ${max}) for 60s. Stopped launching more suites. Suites already running are left to finish.`,
        );
        err.code = LOAD_ABORT;
        throw err;
      }
    } else {
      hotSince = null;
    }
    onWait?.(load1);
    await sleep(2000);
  }
}
