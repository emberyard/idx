// IDX-331: the release side of the changelog (packages/protocol/src/changelog.ts, the one source of truth).
//
//   node scripts/release-notes.ts --check             the app's current version has an entry and the whole list is well formed (CI, every PR)
//   node scripts/release-notes.ts <version>           print that version's release notes (Markdown) for the GitHub release body
//   node scripts/release-notes.ts <version> --yml F   write them into the update feed F (latest-mac.yml) as `releaseNotes`
//
// Exits 1, with the reason, when a version has no entry or the list is malformed. Plain Node: the changelog imports nothing.
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { CHANGELOG, changelogEntry, changelogProblems, renderReleaseNotes, withReleaseNotes } from '../packages/protocol/src/changelog.ts';

const args = process.argv.slice(2);
const fail = (msg: string): never => { console.error(`release-notes: ${msg}`); process.exit(1); };

const problems = changelogProblems(CHANGELOG);
if (problems.length > 0) fail(`packages/protocol/src/changelog.ts is not well formed:\n  - ${problems.join('\n  - ')}`);

const appVersion = (): string =>
  (JSON.parse(readFileSync(fileURLToPath(new URL('../apps/desktop/package.json', import.meta.url)), 'utf8')) as { version: string }).version;

if (args.includes('--check')) {
  const v = appVersion();
  if (!changelogEntry(v)) fail(`apps/desktop is version ${v} but packages/protocol/src/changelog.ts has no entry for it. Add the New / Improved / Fixed lines in the same PR as the version bump.`);
  console.log(`release-notes: ok, version ${v} has an entry (${CHANGELOG.length} versions listed)`);
  process.exit(0);
}

const version = args.find((a) => !a.startsWith('--'));
if (!version) fail('usage: release-notes.ts --check | <version> [--yml <latest-mac.yml>]');
const entry = changelogEntry(version!);
if (!entry) fail(`no changelog entry for ${version}. Add it to packages/protocol/src/changelog.ts before releasing.`);
const notes = renderReleaseNotes(entry!);
const ymlAt = args.indexOf('--yml');
if (ymlAt >= 0) {
  const file = args[ymlAt + 1];
  if (!file) fail('--yml needs a file');
  writeFileSync(file!, withReleaseNotes(readFileSync(file!, 'utf8'), notes));
  console.log(`release-notes: wrote releaseNotes for ${version} into ${file}`);
} else {
  process.stdout.write(notes);
}
