// IDX-1282: pure logic for the local release (scripts/release/local-release.sh). No network, no git, nothing published here.
// Also a tiny CLI so the shell scripts can use it:
//   node local-release-lib.mjs version-check <version> [--release]
//   node local-release-lib.mjs feed-check <dir> <version>        validate latest-mac.yml against the files in <dir>
//   node local-release-lib.mjs sums <dir> <version>              write SHA256SUMS for the five assets
//   node local-release-lib.mjs smoke <IDX.app>                   start the app hidden on a scratch data folder
import { createHash } from 'node:crypto';
import { createReadStream, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { homedir, tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { spawn } from 'node:child_process';

export const FEED_REPO = 'emberyard/idx-releases';
const SEMVER = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z][0-9A-Za-z.-]*))?$/;

/** Parses `1.2.3` or `1.2.3-dryrun`. Throws on anything else (no build metadata, no leading v, no spaces). */
export function parseVersion(v) {
  const m = SEMVER.exec(String(v ?? ''));
  if (!m) throw new Error(`"${v}" is not a version like 0.1.89 or 0.1.89-dryrun`);
  return { major: Number(m[1]), minor: Number(m[2]), patch: Number(m[3]), pre: m[4] ?? null };
}

/** A dry-run version has a pre-release part that says so. It can never be mistaken for, or published as, a release. */
export function isDryRunVersion(v) { return /(^|[.-])dryrun([.-]|$)/.test(parseVersion(v).pre ?? ''); }

/**
 * Decides which version a build gets. A real release uses the repo's version exactly (what the tag-matches-version step did).
 * Only a dry-run suffix may be added, and it must sit on top of a plain version.
 */
export function resolveVersion({ repoVersion, override }) {
  parseVersion(repoVersion);
  if (!override) return { version: repoVersion, dryRun: false };
  const o = parseVersion(override);
  if (!isDryRunVersion(override)) throw new Error(`--version may only set a dry-run version (like 0.1.89-dryrun); a real release uses the repo's ${repoVersion}`);
  return { version: override, dryRun: true, base: `${o.major}.${o.minor}.${o.patch}` };
}

export function defaultOutDir(version, home = homedir()) { return join(home, 'Library/Caches/idx-release', version); }

/** The five files the feed carries, in the order the old workflow uploaded them. */
export function expectedAssets(version) {
  return [`IDX-${version}-arm64.dmg`, `IDX-${version}-arm64.dmg.blockmap`, `IDX-${version}-arm64-mac.zip`, `IDX-${version}-arm64-mac.zip.blockmap`, 'latest-mac.yml'];
}

export function hashFile(file, algo, encoding) {
  return new Promise((resolve, reject) => {
    const h = createHash(algo);
    createReadStream(file).on('data', (d) => h.update(d)).on('error', reject).on('end', () => resolve(h.digest(encoding)));
  });
}

/** `sha256sum`-style lines: "<hex>  <name>", sorted by name, trailing newline. */
export function formatSums(entries) {
  return `${[...entries].sort((a, b) => a.name.localeCompare(b.name)).map((e) => `${e.sha256}  ${e.name}`).join('\n')}\n`;
}

/** Reads the subset of YAML electron-builder writes into latest-mac.yml. Not a general YAML parser. */
export function parseLatestYml(text) {
  const out = { files: [] };
  const lines = text.split('\n');
  let cur = null; let inFiles = false; let block = null;
  const unq = (s) => s.trim().replace(/^'(.*)'$/, '$1').replace(/^"(.*)"$/, '$1');
  for (const line of lines) {
    if (block !== null) { if (/^\s+/.test(line) || line === '') { block.push(line.replace(/^ {2}/, '')); continue; } out.releaseNotes = block.join('\n').trim(); block = null; }
    let m;
    if (/^files:\s*$/.test(line)) { inFiles = true; continue; }
    if ((m = /^\s+-\s+url:\s*(.+)$/.exec(line)) && inFiles) { cur = { url: unq(m[1]) }; out.files.push(cur); continue; }
    if (inFiles && cur && (m = /^\s+(sha512|size|blockMapSize):\s*(.+)$/.exec(line))) { cur[m[1]] = m[1] === 'sha512' ? unq(m[2]) : Number(m[2]); continue; }
    if ((m = /^(releaseNotes):\s*[|>][-+]?\s*$/.exec(line))) { block = []; inFiles = false; continue; }
    if ((m = /^([A-Za-z0-9]+):\s*(.*)$/.exec(line))) { inFiles = false; cur = null; out[m[1]] = m[2] === '' ? '' : unq(m[2]); }
  }
  if (block !== null) out.releaseNotes = block.join('\n').trim();
  return out;
}

/**
 * Checks a latest-mac.yml against the files that sit beside it. `actual` maps file name -> { sha512 (base64), size }.
 * Returns a list of problems; empty means the feed points at the right names, sizes and checksums.
 */
export function feedProblems(yml, version, actual) {
  const problems = [];
  const feed = parseLatestYml(yml);
  if (feed.version !== version) problems.push(`feed version is "${feed.version}", expected "${version}"`);
  const dmg = `IDX-${version}-arm64.dmg`; const zip = `IDX-${version}-arm64-mac.zip`;
  for (const name of [zip, dmg]) if (!feed.files.some((f) => f.url === name)) problems.push(`feed has no files entry for ${name}`);
  for (const f of feed.files) {
    const a = actual[f.url];
    if (!a) { problems.push(`feed lists ${f.url} but that file is not in the output folder`); continue; }
    if (f.sha512 !== a.sha512) problems.push(`${f.url}: feed sha512 does not match the file`);
    if (f.size !== a.size) problems.push(`${f.url}: feed size ${f.size} but file is ${a.size} bytes`);
  }
  if (feed.path !== zip) problems.push(`feed path is "${feed.path}", expected the zip ${zip} (what the updater downloads)`);
  const zipEntry = feed.files.find((f) => f.url === zip);
  if (zipEntry && feed.sha512 !== zipEntry.sha512) problems.push('feed top-level sha512 differs from the zip entry');
  if (!feed.releaseDate) problems.push('feed has no releaseDate');
  return problems;
}

/** What local-publish.sh would do, as lines to print. Pure: it never contacts anything. */
export function publishPlan({ version, dir, repo = FEED_REPO, notesFile }) {
  const tag = `v${version}`;
  return [
    `Feed repo      : ${repo}  (public; the app's updater reads its Latest release)`,
    `Tag            : ${tag}`,
    `Step 1         : gh release create ${tag} --repo ${repo} --draft --title ${tag}${notesFile ? ` --notes-file ${notesFile}` : ''}   (a DRAFT: invisible to users)`,
    ...expectedAssets(version).map((f) => `Step 2 upload  : ${join(dir, f)}  ->  ${repo} ${tag}`),
    'Step 3         : nothing else. It stays a draft. Making it Latest (what users receive) is scripts/release/promote.sh, run by you.',
  ];
}

/** Variables an IDX chat or agent session hands down; the release smoke never passes them to the app (IDX-1390). */
const SMOKE_DROP_EXACT = ['ELECTRON_RUN_AS_NODE', 'CLAUDECODE', 'CLAUDE_CONFIG_DIR', 'CLAUDE_SECURESTORAGE_CONFIG_DIR', 'CLAUDE_PID', 'CLAUDE_EFFORT', 'GEMINI_CLI_HOME', 'CODEX_HOME', 'GROK_HOME', 'IDX_CHAT_ID', 'IDX_CHAT_TOKEN', 'IDX_INSECURE_SECRETS', 'IDX_PHONE_DIR', 'IDX_SHIPPED_BUILD'];
const SMOKE_DROP_PREFIXES = ['CLAUDE_CODE_', 'CLAUDE_AGENT_SDK_', 'IDX_NIGHTLY_'];
/** IDX-1390: the smoke launch of the built app runs on a scratch data folder AND a scratch HOME, with the mock keychain, so it can
 *  never read the owner's agent sign-ins, raise a Keychain dialog or write into his real config. */
export function smokeLaunch(baseEnv, data, home) {
  const env = { ...baseEnv, IDX_DATA_DIR: data, IDX_HIDE_WINDOWS: '1', HOME: home };
  for (const k of Object.keys(env)) if (SMOKE_DROP_EXACT.includes(k) || SMOKE_DROP_PREFIXES.some((p) => k.startsWith(p))) delete env[k];
  return { env, args: ['--use-mock-keychain'] };
}

/** IDX-1666: remove a scratch folder; a child of the app may still write into it, so retry (Node's maxRetries / retryDelay) and,
 *  if it still fails, return a note instead of throwing. Clean-up never changes the smoke result. `rm` is injectable for tests. */
export function removeScratch(dir, rm = rmSync, tries = 4) {
  let last;
  for (let i = 0; i < tries; i++) {
    try { rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }); return ''; } catch (e) { last = e; }
  }
  return `${dir} kept (${last && last.code ? last.code : 'clean-up failed'})`;
}

async function smoke(app) {
  const name = app.replace(/\/$/, '').split('/').pop().replace(/\.app$/, '');
  const data = mkdtempSync(join(tmpdir(), 'idx-release-smoke-'));
  const home = mkdtempSync(join(tmpdir(), 'idx-release-smoke-home-'));
  const exe = join(app, 'Contents/MacOS', name);
  const { env, args } = smokeLaunch(process.env, data, home);
  const child = spawn(exe, args, { env, stdio: 'ignore' });
  let ok = false; let why = 'no host within 90 s';
  for (let i = 0; i < 90; i++) {
    await new Promise((r) => setTimeout(r, 1000));
    if (child.exitCode !== null) { why = `exited with ${child.exitCode}`; break; }
    if (existsSync(join(data, 'host.json'))) { ok = true; why = 'host started'; break; }
  }
  try { child.kill('SIGTERM'); } catch { /* gone */ }
  for (let i = 0; i < 15 && child.exitCode === null; i++) await new Promise((r) => setTimeout(r, 1000));
  if (child.exitCode === null) { try { child.kill('SIGKILL'); } catch { /* */ } }
  const notes = [];
  const homeNote = removeScratch(home); if (homeNote) notes.push(`scratch home ${homeNote}`);
  if (ok) { const dataNote = removeScratch(data); if (dataNote) notes.push(`data ${dataNote}`); } else why += `; data kept at ${data}`;
  if (notes.length) why += `; ${notes.join('; ')}`;
  return { ok, why, data };
}

async function main(argv) {
  const [cmd, a, b] = argv;
  if (cmd === 'version-check') {
    const r = resolveVersion({ repoVersion: a, override: undefined });
    console.log(r.version); return 0;
  }
  if (cmd === 'resolve-version') { // <repoVersion> [override]
    const r = resolveVersion({ repoVersion: a, override: b || undefined });
    console.log(JSON.stringify(r)); return 0;
  }
  if (cmd === 'feed-check') {
    const dir = a; const version = b;
    const yml = readFileSync(join(dir, 'latest-mac.yml'), 'utf8');
    const actual = {};
    for (const f of parseLatestYml(yml).files) {
      const p = join(dir, f.url);
      if (existsSync(p)) actual[f.url] = { sha512: await hashFile(p, 'sha512', 'base64'), size: statSync(p).size };
    }
    const problems = feedProblems(yml, version, actual);
    if (problems.length) { console.error(`feed-check: ${problems.length} problem(s)\n  - ${problems.join('\n  - ')}`); return 1; }
    const feed = parseLatestYml(yml);
    console.log(`feed-check: ok. version ${feed.version}; ${feed.files.map((f) => `${f.url} (${f.size} bytes, sha512 ${f.sha512.slice(0, 12)}...)`).join('; ')}; path ${feed.path}; releaseNotes ${feed.releaseNotes ? 'present' : 'absent'}`);
    return 0;
  }
  if (cmd === 'sums') {
    const entries = [];
    for (const name of expectedAssets(b)) entries.push({ name, sha256: await hashFile(join(a, name), 'sha256', 'hex') });
    writeFileSync(join(a, 'SHA256SUMS'), formatSums(entries));
    console.log(`sums: wrote ${join(a, 'SHA256SUMS')} (${entries.length} files)`); return 0;
  }
  if (cmd === 'smoke') { const r = await smoke(a); console.log(`smoke: ${r.ok ? 'ok' : 'FAILED'}: ${r.why}`); return r.ok ? 0 : 1; }
  console.error('usage: local-release-lib.mjs version-check|resolve-version|feed-check|sums|smoke ...'); return 2;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main(process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.error(`local-release-lib: ${e.message}`); process.exit(1); });
