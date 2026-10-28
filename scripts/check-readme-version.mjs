// IDX-695: fails when the version in README's header line differs from the root package.json version.
// Run by CI right after `release-notes.ts --check`: `node scripts/check-readme-version.mjs`.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const version = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
const readme = readFileSync(join(root, 'README.md'), 'utf8');
// The header line looks like: "macOS, Apple Silicon · v0.1.55 · private beta, working name"
const line = readme.split('\n').find((l) => /macOS, Apple Silicon/.test(l) && /\bv\d+\.\d+\.\d+\b/.test(l));
const found = line?.match(/\bv(\d+\.\d+\.\d+)\b/)?.[1];

if (!found) {
  console.error('README.md: no header line with "macOS, Apple Silicon ... vX.Y.Z" found.');
  process.exit(1);
}
if (found !== version) {
  console.error(`README.md header says v${found} but package.json is v${version}. Bump the README version line in the release PR.`);
  process.exit(1);
}
console.log(`README.md header version v${found} matches package.json.`);
