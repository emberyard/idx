// IDX-331: the release side of the changelog (packages/protocol/src/changelog.ts, the one source of truth).
//
//   node scripts/release-notes.ts --check             the app's current version has an entry and the whole list is well formed (CI, every PR)
//   node scripts/release-notes.ts <version>           print that version's release notes (Markdown) for the GitHub release body
//   node scripts/release-notes.ts <version> --yml F   write them into the update feed F (latest-mac.yml) as `releaseNotes`
//
// Exits 1, with the reason, when a version has no entry, a fragment is malformed, or the folded list is malformed.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { register } from 'node:module';
import { FRAGMENT_DIR, readFragments } from './changelog-fragments.mjs';
import { CHANGELOG, changelogEntry, changelogProblems, fragmentProblems, nextPatchVersion, presentChangelog, renderReleaseNotes, withReleaseNotes } from '../packages/protocol/src/changelog.ts';

// config.ts imports ./config-bypass.js. The sibling-.ts hook has to be registered before that graph loads.
register(new URL('./release/resolve-ts.mjs', import.meta.url));
const { CHANGELOG_LIMITS } = await import('../packages/protocol/src/config.ts');

const args = process.argv.slice(2);
const root = fileURLToPath(new URL('..', import.meta.url));
const fail = (msg: string): never => { console.error(`release-notes: ${msg}`); process.exit(1); };

const appVersion = (): string =>
  (JSON.parse(readFileSync(fileURLToPath(new URL('../apps/desktop/package.json', import.meta.url)), 'utf8')) as { version: string }).version;

const source = readFileSync(new URL('../packages/protocol/src/changelog.ts', import.meta.url), 'utf8');
const fragments = readFragments(join(root, FRAGMENT_DIR));
const fragmentBad = fragmentProblems(fragments);
if (fragmentBad.length > 0) fail(`changelog fragments are not well formed:\n  - ${fragmentBad.join('\n  - ')}`);
const hasNext = /^[ \t]*\/\/ NEXT \(not yet released\)[ \t]*$/m.test(source);
// No NEXT row after a release: the fragments are the entry. Version is the next patch; date is today.
const shown = presentChangelog(CHANGELOG, fragments, {
  hasNext,
  version: nextPatchVersion(appVersion()),
  date: new Date().toISOString().slice(0, 10),
  maxHeadlines: CHANGELOG_LIMITS.maxHeadlines,
});
const problems = changelogProblems(shown, CHANGELOG_LIMITS.maxHeadlines);
if (problems.length > 0) fail(`the changelog (NEXT plus fragments) is not well formed:\n  - ${problems.join('\n  - ')}`);

if (args.includes('--check')) {
  const v = appVersion();
  if (!changelogEntry(v, shown)) fail(`apps/desktop is version ${v} but packages/protocol/src/changelog.ts has no entry for it. Add the New / Improved / Fixed lines in the same PR as the version bump.`);
  console.log(`release-notes: ok, version ${v} has an entry (${shown.length} versions listed, ${fragments.length} fragment${fragments.length === 1 ? '' : 's'})`);
  process.exit(0);
}

const version = args.find((a) => !a.startsWith('--'));
if (!version) fail('usage: release-notes.ts --check | <version> [--yml <latest-mac.yml>]');
const entry = changelogEntry(version!, shown);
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
