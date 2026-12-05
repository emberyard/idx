// IDX-1638: the ONE switch for the live UI suites (`scripts/live/*`, `pnpm live:*`).
// Owner decision 3 Dec 2026: the live suites are switched off everywhere (not per change, not before a release, not nightly).
// Fast tests (typecheck, unit tests, build) stay required. The live scripts stay in the repo so they can come back.
// TO TURN THEM BACK ON: set LIVE_SUITES_REQUIRED to true below (one line). Every release, daily, gate, batch and nightly script reads it from here.
// For one run only (tests, a person trying a suite): IDX_LIVE_SUITES_REQUIRED=1 (on) or =0 (off) overrides the constant.
//   JS:    import { liveSuitesRequired, LIVE_OFF_LINE } from '<path>/scripts/live-switch.mjs'
//   shell: [ "$(node "$ROOT/scripts/live-switch.mjs")" = true ] && echo required
import { pathToFileURL } from 'node:url';

export const LIVE_SUITES_REQUIRED = false;

/** The one plain line every skipped live step prints, so a log is honest about what did not run. */
export const LIVE_OFF_LINE = 'live suites are switched off (IDX-1638)';

/** Pure: is a live suite required right now? The env override wins over the constant. */
export function liveSuitesRequired(env = process.env, constant = LIVE_SUITES_REQUIRED) {
  const v = String(env.IDX_LIVE_SUITES_REQUIRED ?? '').trim().toLowerCase();
  if (['1', 'true', 'yes', 'on'].includes(v)) return true;
  if (['0', 'false', 'no', 'off'].includes(v)) return false;
  return constant === true;
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  console.log(liveSuitesRequired() ? 'true' : 'false');
}
