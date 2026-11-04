import { pathToFileURL } from 'node:url';

// IDX-866: pure decision for "does this release also need a phone (TestFlight) build". No git, no network.
// The phone app is apps/mobile. It builds from apps/mobile plus the two packages it imports. package.json files are ignored:
// the release bump itself edits packages/tokens/package.json and that must not count as a phone change.

export const PHONE_PATHS = ['apps/mobile/', 'packages/phone-core/', 'packages/tokens/'];

/** True when a changed file (repo-relative, as `git diff --name-only` prints it) belongs to the phone app. */
export function isPhoneFile(file) {
  const f = String(file ?? '').replace(/^\.\//, '');
  if (f.endsWith('/package.json') || f === 'package.json') return false;
  return PHONE_PATHS.some((p) => f.startsWith(p));
}

/** { start, reason }. `enabled` is the switch (--no-phone / IDX_RELEASE_PHONE=off). `files` = changed since the last release, before the bump commit. */
export function phoneBuildDecision({ enabled = true, files = [] } = {}) {
  if (!enabled) return { start: false, reason: 'switched off (--no-phone or IDX_RELEASE_PHONE=off)' };
  const hits = files.filter(isPhoneFile);
  if (hits.length === 0) return { start: false, reason: 'no phone code changed since the last release' };
  return { start: true, reason: `${hits.length} phone file${hits.length === 1 ? '' : 's'} changed, e.g. ${hits[0]}` };
}

// CLI for the test and for a manual check: node phone-policy.mjs <file...>   prints yes/no, exit 0 when a build would start.
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url) {
  const d = phoneBuildDecision({ files: process.argv.slice(2) });
  console.log(`${d.start ? 'yes' : 'no'}: ${d.reason}`);
  process.exit(d.start ? 0 : 1);
}
