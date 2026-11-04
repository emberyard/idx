import { pathToFileURL } from 'node:url';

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

/** IDX-865: parallel unless the caller asked for --serial or set IDX_RELEASE_SERIAL=1. An explicit --serial wins over --parallel. */
export function resolveParallel({ serial = false, env = {} } = {}) {
  if (serial) return false;
  return !['1', 'true', 'yes'].includes(String(env.IDX_RELEASE_SERIAL ?? '').toLowerCase());
}

export function watchArguments(version, { parallel = false } = {}) {
  return ['scripts/release/release-watch.sh', version, ...(parallel ? ['--parallel'] : [])];
}

/** Both timelines, so a dry run shows what --parallel changes before anyone uses it. */
export function formatTimelines() {
  return [
    'timeline --serial: cheap checks, PR CI, squash-merge, wait for post-merge gate, tag, build, watch',
    'timeline --parallel: cheap checks, PR CI, squash-merge, tag immediately, draft build overlaps the post-merge gate, promote only after gate is green, then feed sha512 size staple Gatekeeper signature',
  ].join('\n');
}

if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const [cmd, arg] = process.argv.slice(2);
  if (cmd === 'may-promote') {
    const ok = mayPromote(arg);
    console.log(ok ? 'yes' : 'no');
    process.exit(ok ? 0 : 1);
  }
  console.error('usage: parallel-policy.mjs may-promote <green|red|pending>');
  process.exit(2);
}
