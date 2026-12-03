import { pathToFileURL } from 'node:url';
import { liveSuitesRequired } from '../live-switch.mjs';

// IDX-771: pure decisions for the release command. The shell steps call `may-promote` and refuse to publish on anything but green.
// Default local heavy checks are off.
// IDX-865: parallel is the DEFAULT. The tag no longer waits for the post-merge gate. The build uploads a DRAFT; the live feed changes only after
// release-watch sees the gate green (mayPromote). --serial (or IDX_RELEASE_SERIAL=1) restores the old order: wait for the gate, then tag.

/** Cheap checks always run. pnpm typecheck / test / build run only with --local-tests, and --skip-gate forces them off. */
export function localCheckCommands({ localTests = false, skipGate = false } = {}) {
  const cheap = [
    ['node', ['scripts/check-readme-version.mjs']],
    ['node', ['scripts/check-rollback-schemas.mjs']],
    ['node', ['scripts/release-notes.ts', '--check']],
    ['node', ['scripts/compat/snapshot.mjs', '--check']],
  ];
  if (!localTests || skipGate) return cheap;
  return [...cheap, ['pnpm', ['typecheck']], ['pnpm', ['test']], ['pnpm', ['build']]];
}

/** Map a check-run "status conclusion" line to green / red / pending. */
export function gateVerdict(statusLine) {
  const line = String(statusLine ?? '').trim();
  if (line === 'completed success') return 'green';
  if (line.startsWith('completed ')) return 'red';
  return 'pending';
}

/** True only when the post-merge CI gate is green. Pending and red must not promote. */
export function mayPromote(verdict) {
  return verdict === 'green';
}

/**
 * IDX-1136: a draft becomes public only when the CI gate is green AND release/regression is success.
 * Pending or missing regression waits. Failure refuses. skipRegression is the hand-typed --skip-regression
 * waiver (prints WAIVED, still needs a green gate). The coordinator never sets it.
 * @returns {{ publish: boolean, kind: 'promote' | 'wait' | 'refused' | 'waived', reason: string }}
 */
export function publishDecision({ gate, regression, skipRegression = false, regressionRequired = liveSuitesRequired() } = {}) {
  const g = gate === 'green' ? 'green' : gate === 'red' ? 'red' : 'pending';
  const raw = String(regression ?? '').trim();
  const reg = raw === 'success' ? 'success' : raw === 'failure' || raw === 'error' ? 'failure' : 'pending';
  if (g === 'red') return { publish: false, kind: 'refused', reason: 'NOT PUBLISHED. CI gate is red' };
  if (g !== 'green') return { publish: false, kind: 'wait', reason: 'NOT PUBLISHED. CI gate is not green yet' };
  // IDX-1638: live suites are switched off, so there is no release/regression status to wait for.
  if (!regressionRequired) return { publish: true, kind: 'promote', reason: 'gate green; live suites are switched off (IDX-1638), release/regression is not required' };
  if (reg === 'success') return { publish: true, kind: 'promote', reason: 'gate green and release/regression is success' };
  if (skipRegression) return { publish: true, kind: 'waived', reason: 'WAIVED: --skip-regression. release/regression is not success' };
  if (reg === 'failure') return { publish: false, kind: 'refused', reason: 'NOT PUBLISHED. release/regression failed' };
  return { publish: false, kind: 'wait', reason: 'NOT PUBLISHED. release/regression is still pending' };
}

/** IDX-865: parallel unless the caller asked for --serial or set IDX_RELEASE_SERIAL=1. An explicit --serial wins over --parallel. */
export function resolveParallel({ serial = false, env = {} } = {}) {
  if (serial) return false;
  return !['1', 'true', 'yes'].includes(String(env.IDX_RELEASE_SERIAL ?? '').toLowerCase());
}

/**
 * IDX-961: does release.mjs start scripts/release/regression.sh itself right after the tag push. Only in the parallel (draft-then-publish) order: the
 * serial order already waited for the post-merge gate, and the regression is what lets promote.sh publish the draft. `enabled` is the switch
 * (--no-regression / IDX_RELEASE_REGRESSION=off). It never waives; a waiver stays a person's call (regression.sh --waive).
 */
export function regressionStartDecision({ enabled = true, parallel = true, required = liveSuitesRequired() } = {}) {
  if (!required) return { start: false, reason: 'live suites are switched off (IDX-1638)' };
  if (!enabled) return { start: false, reason: 'switched off (--no-regression or IDX_RELEASE_REGRESSION=off): run scripts/release/regression.sh <version> by hand, the draft is not published without it' };
  // IDX-1136: --serial used to skip the regression and let the build publish on a green CI gate alone.
  if (!parallel) return { start: true, reason: 'serial order still starts the regression: nothing publishes until release/regression is success' };
  return { start: true, reason: 'draft-then-publish order: the regression runs while the draft builds' };
}

export function watchArguments(version, { parallel = false } = {}) {
  return ['scripts/release/release-watch.sh', version, ...(parallel ? ['--parallel'] : [])];
}

/** Both timelines, so a dry run shows what --parallel changes before anyone uses it. */
export function formatTimelines() {
  return [
    'timeline --serial: cheap checks, PR CI, squash-merge, wait for post-merge gate, tag, build a draft, start the regression, publish only after release/regression is success and the gate is green, watch',
    'timeline --parallel: cheap checks, PR CI, squash-merge, tag immediately, draft build overlaps the post-merge gate and the regression, publish only after release/regression is success and the gate is green, then feed sha512 size staple Gatekeeper signature',
  ].join('\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'may-promote') {
    const ok = mayPromote(arg);
    console.log(ok ? 'yes' : 'no');
    process.exit(ok ? 0 : 1);
  }
  if (cmd === 'may-publish') {
    const regression = process.argv[4] && !process.argv[4].startsWith('--') ? process.argv[4] : 'pending';
    const decision = publishDecision({
      gate: arg,
      regression,
      skipRegression: process.argv.includes('--skip-regression'),
    });
    console.log(decision.kind);
    console.log(decision.reason);
    process.exit(decision.publish ? 0 : decision.kind === 'wait' ? 10 : 1);
  }
  console.error('usage: parallel-policy.mjs may-promote <green|red|pending> | may-publish <gate> <regression> [--skip-regression]');
  process.exit(2);
}
