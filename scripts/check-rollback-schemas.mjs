// IDX-733: fails when ROLLBACK.knownSchemas (packages/protocol/src/config.ts) lacks a released version, or names the wrong schema.
// Install previous version needs the data format (migrations.length) of the release it goes back to. The host only records the
// versions this Mac really ran, so a skipped release, and every release before 0.1.57, must be in the table. Run by CI:
// `node scripts/check-rollback-schemas.mjs` (needs the v* tags; CI fetches them). `--version X.Y.Z` checks as if package.json said X.Y.Z.
//
// Rule: every tag vA.B.C with ROLLBACK.minTarget <= A.B.C < package.json version is in the table, with the schema read from that
// tag's apps/host/src/db/migrations.ts. A bump PR that forgets the previous release fails here.
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { register } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const arg = process.argv.indexOf('--version');
const version = arg > 0 ? process.argv[arg + 1] : JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).version;
// config.ts imports ./config-bypass.js. Map that specifier to the .ts file before the graph loads.
register(new URL('./release/resolve-ts.mjs', import.meta.url));
const { ROLLBACK } = await import(pathToFileURL(join(root, 'packages/protocol/src/config.ts')).href);
const MIGRATIONS = 'apps/host/src/db/migrations.ts';

const parse = (v) => v.split('.').map(Number);
const cmp = (a, b) => { const x = parse(a); const y = parse(b); for (let i = 0; i < 3; i++) if (x[i] !== y[i]) return x[i] - y[i]; return 0; };
const git = (...a) => execFileSync('git', ['-C', root, ...a], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });

const released = git('tag', '--list', 'v*').split('\n').map((t) => t.trim()).filter((t) => /^v\d+\.\d+\.\d+$/.test(t)).map((t) => t.slice(1))
  .filter((v) => cmp(v, ROLLBACK.minTarget) >= 0 && cmp(v, version) < 0).sort(cmp);
if (released.length === 0) {
  console.error(`No v* tags from ${ROLLBACK.minTarget} below ${version} in this checkout. Fetch them first: git fetch --depth=1 origin '+refs/tags/v*:refs/tags/v*'`);
  process.exit(1);
}

const dir = mkdtempSync(join(tmpdir(), 'idx-schemas-'));
const problems = [];
try {
  for (const v of released) {
    const file = join(dir, `migrations-${v}.ts`);
    writeFileSync(file, git('show', `v${v}:${MIGRATIONS}`));
    const real = (await import(pathToFileURL(file).href)).migrations.length;
    const listed = ROLLBACK.knownSchemas[v];
    if (listed === undefined) problems.push(`${v}: missing (its ${MIGRATIONS} has ${real} migrations). Add '${v}': ${real} to ROLLBACK.knownSchemas.`);
    else if (listed !== real) problems.push(`${v}: the table says ${listed}, the tag has ${real} migrations.`);
  }
} finally { rmSync(dir, { recursive: true, force: true }); }

if (problems.length > 0) {
  console.error(`ROLLBACK.knownSchemas (packages/protocol/src/config.ts) is out of date for a ${version} build; Install previous version would refuse these:\n  ${problems.join('\n  ')}`);
  process.exit(1);
}
console.log(`ROLLBACK.knownSchemas covers all ${released.length} releases ${released[0]}..${released.at(-1)} below ${version}, each matching its tag.`);
