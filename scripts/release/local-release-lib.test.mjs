// IDX-1282: node --test scripts/release/local-release-lib.test.mjs
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { defaultOutDir, expectedAssets, feedProblems, formatSums, hashFile, isDryRunVersion, parseLatestYml, parseVersion, publishPlan, removeScratch, resolveVersion, smokeLaunch } from './local-release-lib.mjs';

const YML = (v, over = {}) => [
  `version: ${v}`, 'files:',
  `  - url: IDX-${v}-arm64-mac.zip`, `    sha512: ${over.zipSha ?? 'ZIP='}`, `    size: ${over.zipSize ?? 10}`, '    blockMapSize: 1',
  `  - url: IDX-${v}-arm64.dmg`, '    sha512: DMG=', '    size: 20',
  `path: ${over.path ?? `IDX-${v}-arm64-mac.zip`}`, `sha512: ${over.topSha ?? 'ZIP='}`, "releaseDate: '2026-11-21T00:00:00.000Z'",
  'releaseNotes: |', '  One line', '  Two lines', '',
].join('\n');
const ACTUAL = (v) => ({ [`IDX-${v}-arm64-mac.zip`]: { sha512: 'ZIP=', size: 10 }, [`IDX-${v}-arm64.dmg`]: { sha512: 'DMG=', size: 20 } });

test('parseVersion accepts plain and dry-run versions and rejects junk', () => {
  assert.deepEqual(parseVersion('0.1.89'), { major: 0, minor: 1, patch: 89, pre: null });
  assert.equal(parseVersion('0.1.89-dryrun').pre, 'dryrun');
  for (const bad of ['v0.1.89', '0.1', '0.1.89+x', '', undefined, '0.1.89 ']) assert.throws(() => parseVersion(bad));
});

test('isDryRunVersion only trusts a dryrun suffix', () => {
  assert.equal(isDryRunVersion('0.1.89-dryrun'), true);
  assert.equal(isDryRunVersion('0.1.89-dryrun.2'), true);
  assert.equal(isDryRunVersion('0.1.89'), false);
  assert.equal(isDryRunVersion('0.1.89-rc.1'), false);
});

test('resolveVersion: real release = repo version; override only for dry runs', () => {
  assert.deepEqual(resolveVersion({ repoVersion: '0.1.89' }), { version: '0.1.89', dryRun: false });
  assert.equal(resolveVersion({ repoVersion: '0.1.85', override: '0.1.89-dryrun' }).dryRun, true);
  assert.throws(() => resolveVersion({ repoVersion: '0.1.85', override: '0.1.89' }), /only set a dry-run version/);
  assert.throws(() => resolveVersion({ repoVersion: '0.1.85', override: '0.1.89-rc.1' }), /only set a dry-run version/);
  assert.throws(() => resolveVersion({ repoVersion: 'garbage' }));
});

test('default output folder is outside the repo, per version', () => {
  assert.equal(defaultOutDir('0.1.89', '/Users/x'), '/Users/x/Library/Caches/idx-release/0.1.89');
});

test('expectedAssets matches the five files promote.sh waits for', () => {
  assert.deepEqual(expectedAssets('0.1.89'), ['IDX-0.1.89-arm64.dmg', 'IDX-0.1.89-arm64.dmg.blockmap', 'IDX-0.1.89-arm64-mac.zip', 'IDX-0.1.89-arm64-mac.zip.blockmap', 'latest-mac.yml']);
});

test('parseLatestYml reads files, top-level keys and block release notes', () => {
  const f = parseLatestYml(YML('0.1.89'));
  assert.equal(f.version, '0.1.89');
  assert.equal(f.files.length, 2);
  assert.equal(f.files[0].size, 10);
  assert.equal(f.path, 'IDX-0.1.89-arm64-mac.zip');
  assert.equal(f.releaseDate, '2026-11-21T00:00:00.000Z');
  assert.equal(f.releaseNotes, 'One line\nTwo lines');
});

test('feedProblems: clean feed has none', () => assert.deepEqual(feedProblems(YML('0.1.89'), '0.1.89', ACTUAL('0.1.89')), []));

test('feedProblems catches wrong version, checksum, size, path, missing file', () => {
  assert.match(feedProblems(YML('0.1.88'), '0.1.89', ACTUAL('0.1.88')).join('|'), /feed version is "0.1.88"/);
  const a = ACTUAL('0.1.89'); a['IDX-0.1.89-arm64.dmg'].sha512 = 'OTHER=';
  assert.match(feedProblems(YML('0.1.89'), '0.1.89', a).join('|'), /dmg: feed sha512 does not match/);
  const s = ACTUAL('0.1.89'); s['IDX-0.1.89-arm64-mac.zip'].size = 11;
  assert.match(feedProblems(YML('0.1.89'), '0.1.89', s).join('|'), /feed size 10 but file is 11/);
  assert.match(feedProblems(YML('0.1.89', { path: 'IDX-0.1.89-arm64.dmg' }), '0.1.89', ACTUAL('0.1.89')).join('|'), /feed path/);
  assert.match(feedProblems(YML('0.1.89'), '0.1.89', {}).join('|'), /not in the output folder/);
  assert.match(feedProblems(YML('0.1.89', { topSha: 'X=' }), '0.1.89', ACTUAL('0.1.89')).join('|'), /top-level sha512/);
});

test('formatSums sorts by name and matches sha256sum layout', () => {
  assert.equal(formatSums([{ name: 'b', sha256: '2' }, { name: 'a', sha256: '1' }]), '1  a\n2  b\n');
});

test('hashFile gives the known digests', async () => {
  const f = join(mkdtempSync(join(tmpdir(), 'lr-')), 'x'); writeFileSync(f, 'abc');
  assert.equal(await hashFile(f, 'sha256', 'hex'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
  assert.equal(await hashFile(f, 'sha512', 'base64'), '3a81oZNherrMQXNJriBBMRLm+k6JqX6iCp7u5ktV05ohkpkqJ0/BqDa6PCOj/uu9RU1EI2Q86A4qmslPpUyknw==');
});

test('publishPlan names the repo, tag, draft and all five uploads, and never publishes', () => {
  const p = publishPlan({ version: '0.1.89', dir: '/o' }).join('\n');
  assert.match(p, /--draft/);
  assert.equal((p.match(/Step 2 upload/g) ?? []).length, 5);
  assert.match(p, /emberyard\/idx-releases/);
  assert.match(p, /promote\.sh, run by you/);
});

test('IDX-1390 smoke launch: scratch data and HOME, mock keychain, no inherited agent or chat variables', () => {
  const { env, args } = smokeLaunch({ PATH: '/bin', HOME: '/Users/real', CLAUDE_CONFIG_DIR: '/real/claude', IDX_CHAT_TOKEN: 't', CLAUDE_CODE_SESSION_ID: 's', IDX_NIGHTLY_GATE: '1', ELECTRON_RUN_AS_NODE: '1', IDX_DATA_DIR: '/real/data' }, '/tmp/d', '/tmp/h');
  assert.deepEqual(args, ['--use-mock-keychain']);
  assert.deepEqual(env, { PATH: '/bin', HOME: '/tmp/h', IDX_DATA_DIR: '/tmp/d', IDX_HIDE_WINDOWS: '1' });
});

test('IDX-1666 scratch clean-up never throws: ENOTEMPTY is retried, then reported as a note', () => {
  let calls = 0;
  const flaky = () => { calls++; if (calls < 3) throw Object.assign(new Error('not empty'), { code: 'ENOTEMPTY' }); };
  assert.equal(removeScratch('/tmp/x', flaky), '');
  assert.equal(calls, 3);
  const stuck = () => { throw Object.assign(new Error('not empty'), { code: 'ENOTEMPTY' }); };
  assert.match(removeScratch('/tmp/x', stuck, 2), /kept \(ENOTEMPTY\)/);
});
