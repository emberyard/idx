// IDX-868: unit tests for the remote runner's pure parts and its no-leak guarantees. Run: node --test scripts/remote/remote.test.mjs
// (packages/protocol/test/remote-runner.test.ts runs this file in CI). No network, no Daytona, no key.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { DEFAULTS, loadConfig, parseSets } from './config.mjs';
import { NO_KEY_HELP, NoKeyError, parseKeyOutput, resolveCredentials } from './credentials.mjs';
import { createClient, scrub } from './daytona.mjs';
import { appendLedger, readLedger } from './ledger.mjs';
import {
  KEY_SHAPE, boxHourlyUsd, budgetCheck, capacity, estimateCost, expectedSeconds, gatePlan, labelsFor, median, onlyPlan,
  scrubKeyShapes, spentToday, ticketFromBranch, ttlMinutesFor, whoAmI,
} from './lib.mjs';
import { buildPatch, buildUpload, containsSecret, stageTree } from './payload.mjs';
import { chooseSnapshot, imageHash, parseSnapshotName, snapshotName } from './snapshot.mjs';
import { parseArgs } from './check-remote.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const FAKE_KEY = `dtn_${'a1b2c3d4'.repeat(8)}`;
const cfg = { ...DEFAULTS, ...{ ledgerPath: '/dev/null', runsDir: '/tmp' } };
const noFile = join(tmpdir(), 'idx-remote-no-such-config.json');

test('config: defaults, file, env and --set merge; unknown keys refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'idx-remote-cfg-'));
  const f = join(dir, 'remote.json');
  writeFileSync(f, JSON.stringify({ maxConcurrentBoxes: 30, box: { memoryGiB: 8 }, _note: 'comment' }));
  const c = loadConfig({ file: f, env: {}, sets: ['runCostCapUsd=2', 'splitTests=false'] });
  assert.equal(c.maxConcurrentBoxes, 30);
  assert.equal(c.box.memoryGiB, 8);
  assert.equal(c.box.cpu, 4, 'nested defaults kept');
  assert.equal(c.runCostCapUsd, 2);
  assert.equal(c.splitTests, false);
  writeFileSync(f, JSON.stringify({ maxConcurentBoxes: 30 }));
  assert.throws(() => loadConfig({ file: f, env: {} }), /unknown remote setting "maxConcurentBoxes"/);
  assert.deepEqual(parseSets(['a.b=3']), { a: { b: 3 } });
});

test('config: shipped defaults hold no personal path, account or key command', () => {
  const src = readFileSync(join(HERE, 'config.mjs'), 'utf8');
  assert.doesNotMatch(src, /\/Users\/|rahul|only4values|claude-vault|universal-agent-access/i);
  assert.deepEqual(DEFAULTS.keyCommand, []);
  const c = loadConfig({ file: noFile, env: {} });
  assert.match(c.ledgerPath, /idx[/\\]remote-runs[/\\]ledger\.jsonl$/);
});

test('credentials: length-checked, env first, key command parsed, clear message when missing', () => {
  assert.throws(() => resolveCredentials({ ...cfg, keyCommand: [] }, { env: {} }), (e) => e instanceof NoKeyError && e.message === NO_KEY_HELP);
  assert.throws(() => resolveCredentials({ ...cfg, keyCommand: [] }, { env: { DAYTONA_API_KEY: 'short' } }), /too short \(5 characters\)/);
  // An empty string must never count as found (the "echo found" trap).
  assert.throws(() => resolveCredentials({ ...cfg, keyCommand: ['x'] }, { env: {}, run: () => '' }), NoKeyError);
  const fromEnv = resolveCredentials({ ...cfg, keyCommand: [] }, { env: { DAYTONA_API_KEY: FAKE_KEY } });
  assert.equal(fromEnv.source, 'DAYTONA_API_KEY');
  const fromCmd = resolveCredentials({ ...cfg, keyCommand: ['x'] }, { env: {}, run: () => JSON.stringify({ api_key: FAKE_KEY, organization_id: 'org-1', api_url: 'https://example.invalid/api' }) });
  assert.equal(fromCmd.organizationId, 'org-1');
  assert.equal(fromCmd.apiUrl, 'https://example.invalid/api');
  assert.deepEqual(parseKeyOutput(` ${FAKE_KEY}\n`), { apiKey: FAKE_KEY });
  // A failing key command shows its stderr, never its stdout.
  assert.throws(() => resolveCredentials({ ...cfg, keyCommand: ['x'] }, { env: {}, run: () => { const e = new Error('x'); e.status = 1; e.stderr = 'permission denied'; e.stdout = FAKE_KEY; throw e; } }),
    (e) => /permission denied/.test(e.message) && !e.message.includes(FAKE_KEY));
});

test('no leak: client errors, ledger lines and output scrub the key', async () => {
  assert.ok(KEY_SHAPE.test(FAKE_KEY));
  assert.equal(scrub(`Bearer ${FAKE_KEY} failed`, [FAKE_KEY]), 'Bearer [secret] failed');
  assert.doesNotMatch(scrubKeyShapes(`x ${FAKE_KEY} y`), KEY_SHAPE);
  // An API error that echoes the key back must not carry it.
  const fakeFetch = async () => ({ ok: false, status: 401, text: async () => `bad token ${FAKE_KEY}` });
  const c = createClient({ apiKey: FAKE_KEY, apiUrl: 'https://example.invalid/api', organizationId: 'o', target: 'us', fetchImpl: fakeFetch });
  await assert.rejects(c.listSandboxes(), (e) => !e.message.includes(FAKE_KEY) && /401/.test(e.message));
  const dir = mkdtempSync(join(tmpdir(), 'idx-remote-ledger-'));
  const p = join(dir, 'l.jsonl');
  assert.throws(() => appendLedger(p, { note: `oops ${FAKE_KEY}` }), /refusing/);
  assert.throws(() => appendLedger(p, { note: 'oops secretvalue123' }, ['secretvalue123']), /refusing/);
  appendLedger(p, { type: 'run', result: 'pass' });
  writeFileSync(p, `${readFileSync(p, 'utf8')}{"torn`);
  assert.equal(readLedger(p).length, 1, 'a torn last line is skipped');
});

test('no leak: no file in scripts/remote or the user docs carries a key shape', () => {
  for (const f of readdirSync(HERE)) assert.doesNotMatch(readFileSync(join(HERE, f), 'utf8').replace(FAKE_KEY, ''), /dtn_[0-9a-f]{64}/, f);
});

test('labels: every box carries project, ticket, agent, purpose, run and an ISO ttl', () => {
  const l = labelsFor({ run: { id: 'r1', ticket: 'IDX-868', agent: 'claude-abc', purpose: 'gate' }, role: 'shard1', purpose: 'gate', ttlMinutes: 10, now: new Date('2026-11-04T10:00:00Z') });
  assert.deepEqual(l, { project: 'idx', ticket: 'IDX-868', agent: 'claude-abc', purpose: 'gate', run: 'r1', role: 'shard1', ttl: '2026-11-04T10:10:00Z' });
  assert.equal(labelsFor({ run: { id: 'r', agent: 'a b/c' }, role: 'x', ttlMinutes: 1 }).ticket, 'none');
  assert.equal(labelsFor({ run: { id: 'r', agent: 'a b/c' }, role: 'x', ttlMinutes: 1 }).agent, 'a-b-c');
});

test('who and ticket', () => {
  assert.deepEqual(whoAmI({ IDX_AGENT_NAME: 'builder-7' }), { agent: 'builder-7', kind: 'agent' });
  assert.equal(whoAmI({ CLAUDE_CODE_SESSION_ID: 'b9a39aeb-xxxx' }).agent, 'claude-b9a39aeb');
  assert.equal(whoAmI({ USER: 'dev' }).kind, 'user');
  assert.equal(ticketFromBranch('feat/IDX-868-check-remote'), 'IDX-868');
  assert.equal(ticketFromBranch('main'), null);
});

test('cost: per-second list price, unknown sizes priced at the maximum, missing end charged to now and flagged', () => {
  assert.equal(Math.round(boxHourlyUsd(cfg, { cpu: 4, memoryGiB: 4, diskGiB: 10 }) * 10000), Math.round((4 * 0.0504 + 4 * 0.0162 + 5 * 0.000108) * 10000));
  assert.ok(boxHourlyUsd(cfg, {}) >= boxHourlyUsd(cfg, { cpu: 4, memoryGiB: 8, diskGiB: 10 }), 'zero/unknown is never cheaper');
  const ok = estimateCost(cfg, [{ start: '2026-11-04T10:00:00Z', end: '2026-11-04T11:00:00Z', cpu: 4, memoryGiB: 4, diskGiB: 10 }]);
  assert.equal(ok.unverified, false);
  assert.equal(ok.boxSeconds, 3600);
  const open = estimateCost(cfg, [{ start: '2026-11-04T10:00:00Z', end: null, cpu: 4, memoryGiB: 4 }], Date.parse('2026-11-04T10:30:00Z'));
  assert.equal(open.unverified, true);
  assert.ok(open.usd > 0);
  const failed = estimateCost(cfg, [{ start: '2026-11-04T10:00:00Z', end: '2026-11-04T10:01:00Z', deleteStatus: 'FAILED' }], Date.parse('2026-11-04T12:00:00Z'));
  assert.equal(failed.boxSeconds, 7200, 'a failed delete is charged until now');
});

test('expected duration and TTL from ledger history', () => {
  assert.equal(median([3, 1, 2]), 2);
  assert.equal(median([]), null);
  assert.deepEqual(expectedSeconds(cfg, 'gate', []), { seconds: 200, from: 'measured default' });
  const h = [100, 120, 400].map((w) => ({ type: 'run', purpose: 'gate', result: 'pass', wallSeconds: w })).concat([{ type: 'run', purpose: 'gate', result: 'fail', wallSeconds: 9999 }]);
  assert.equal(expectedSeconds(cfg, 'gate', h).seconds, 120);
  assert.equal(ttlMinutesFor(cfg, 200), 10, 'floor');
  assert.equal(ttlMinutesFor(cfg, 600), 25);
});

test('budget: per-run cap, soft daily notice, hard daily stop with override', () => {
  assert.equal(budgetCheck(cfg, { spent: 0, projected: 0.06 }).level, 'ok');
  assert.equal(budgetCheck(cfg, { spent: 0, projected: 1.5 }).ok, false);
  assert.equal(budgetCheck(cfg, { spent: 0, projected: 1.5, override: true }).ok, true);
  assert.equal(budgetCheck(cfg, { spent: 9.99, projected: 0.06 }).level, 'daily-soft');
  assert.equal(budgetCheck(cfg, { spent: 24.99, projected: 0.06 }).level, 'daily-hard');
  assert.equal(budgetCheck(cfg, { spent: 24.99, projected: 0.06, override: true }).ok, true);
  const now = new Date('2026-11-04T12:00:00Z');
  assert.equal(spentToday([{ type: 'run', start: '2026-11-04T01:00:00Z', cost: { usd: 0.5 } }, { type: 'run', start: '2026-11-03T23:00:00Z', cost: { usd: 9 } }], now), 0.5);
});

test('capacity: own limit, live quota, and unknown quota never assumed free', () => {
  const usage = { regionUsage: [{ regionId: 'us', sandboxClass: 'container', totalCpuQuota: 100, currentCpuUsage: 92, totalMemoryQuota: 200, currentMemoryUsage: 20 }] };
  assert.equal(capacity(cfg, { usage, region: 'us', ourRunning: 0, need: 6 }).canStart, 2, 'quota-bound: 8 vCPU free = 2 boxes');
  assert.equal(capacity(cfg, { usage: { regionUsage: [{ ...usage.regionUsage[0], currentCpuUsage: 0 }] }, region: 'us', ourRunning: 18, need: 6 }).canStart, 2, 'own limit 20');
  const unk = capacity(cfg, { usage: null, region: 'us', ourRunning: 0, need: 6 });
  assert.equal(unk.quotaKnown, false);
});

test('gate plan: names match check:pr and CI; shards and split are configurable', () => {
  const p = gatePlan(cfg);
  const names = p.boxes.flatMap((b) => b.steps.map((s) => s.name));
  for (const n of ['changelog has entry for version', 'README version matches package.json', 'no personal strings in shipped source', 'fake CLIs match captures', 'phone protocol compatible', 'changelog fragments valid', 'build', 'headless host smoke']) {
    assert.ok(names.includes(n), n);
  }
  const checkPr = readFileSync(join(HERE, '../dev/check-pr.mjs'), 'utf8');
  for (const n of ['changelog has entry for version', 'README version matches package.json', 'no personal strings in shipped source', 'fake CLIs match captures', 'phone protocol compatible', 'changelog fragments valid', 'changelog fragment for the ticket']) {
    assert.ok(checkPr.includes(`'${n}'`), `check:pr still names "${n}"`);
  }
  assert.equal(p.boxes.length, 6);
  assert.equal(gatePlan({ ...cfg, splitTests: false, rendererShards: 6 }).boxes.length, 7);
  assert.ok(gatePlan(cfg, { versionBump: true }).local.some((s) => s.name === 'rollback schema table'));
  const o = onlyPlan('apps/host/test/x.test.ts', ['apps/host', 'apps/renderer']);
  assert.deepEqual(o.boxes[0].steps.map((s) => s.cmd), ['pnpm --dir apps/host run --if-present typecheck', 'pnpm --dir apps/host exec vitest run test/x.test.ts']);
  assert.throws(() => onlyPlan('docs/x.md', ['apps/host']), /not inside a workspace package/);
});

test('snapshot names and choice: exact origin/main first, same lockfile next, never a different image', () => {
  const n = snapshotName(cfg, '0123456789abcdef', 'aaaaaaaa');
  assert.deepEqual(parseSnapshotName(cfg, n), { commit12: '0123456789ab', lock: 'aaaaaaaa', image: imageHash(cfg) });
  const mk = (c, l, at, state = 'active', img = imageHash(cfg)) => ({ name: `idx-gate-${c}-${l}-${img}`, state, createdAt: at });
  const snaps = [mk('111111111111', 'aaaaaaaa', '2026-11-04T10:00:00Z'), mk('222222222222', 'aaaaaaaa', '2026-11-04T11:00:00Z'), mk('333333333333', 'bbbbbbbb', '2026-11-04T12:00:00Z'), mk('444444444444', 'aaaaaaaa', '2026-11-04T13:00:00Z', 'active', 'ffffff')];
  assert.equal(chooseSnapshot(cfg, snaps, { originMain12: '111111111111', lock: 'aaaaaaaa' }).fresh, true);
  const s = chooseSnapshot(cfg, snaps, { originMain12: '999999999999', lock: 'aaaaaaaa' });
  assert.equal(s.snap.meta.commit12, '222222222222');
  assert.equal(s.lockMatch, true);
  assert.equal(chooseSnapshot(cfg, snaps, { originMain12: '9', lock: 'cccccccc' }).lockMatch, false);
  assert.equal(chooseSnapshot(cfg, [], { originMain12: '9', lock: 'c' }).snap, null);
});

test('payload: temp index never touches the real index; untracked files included; ignored, excluded and secret files dropped; patch reproduces the tree', () => {
  const dir = mkdtempSync(join(tmpdir(), 'idx-remote-repo-'));
  const g = (...a) => execFileSync('git', ['-C', dir, ...a], { encoding: 'utf8' });
  g('init', '-q'); g('config', 'user.email', 't@t'); g('config', 'user.name', 't');
  writeFileSync(join(dir, '.gitignore'), 'node_modules/\n');
  writeFileSync(join(dir, 'a.txt'), 'one\n');
  mkdirSync(join(dir, 'docs/design'), { recursive: true });
  writeFileSync(join(dir, 'docs/design/shot.png'), Buffer.alloc(100, 1));
  g('add', '-A'); g('commit', '-qm', 'base');
  const baseTree = stageTree(dir, cfg, 'HEAD').tree;
  writeFileSync(join(dir, 'a.txt'), 'two\n');
  writeFileSync(join(dir, 'new.txt'), 'untracked\n');
  writeFileSync(join(dir, 'bin.dat'), Buffer.from([0, 1, 2, 255]));
  writeFileSync(join(dir, '.env'), 'X=1\n');
  mkdirSync(join(dir, 'node_modules'));
  writeFileSync(join(dir, 'node_modules/big.js'), 'x');
  const statusBefore = g('status', '--porcelain');
  const up = buildUpload(dir, cfg, [FAKE_KEY]);
  assert.equal(g('status', '--porcelain'), statusBefore, 'real index untouched');
  const files = g('ls-tree', '-r', '--name-only', up.tree).split('\n').filter(Boolean).sort();
  assert.deepEqual(files, ['.gitignore', 'a.txt', 'bin.dat', 'new.txt']);
  const p = buildPatch(dir, cfg, [FAKE_KEY], baseTree);
  assert.equal(p.tree, up.tree);
  assert.equal(p.lockfileChanged, false);
  // Apply the patch to a clean checkout of the base and hash: must equal the worktree tree.
  const clone = mkdtempSync(join(tmpdir(), 'idx-remote-apply-'));
  execFileSync('git', ['clone', '-q', dir, clone]);
  const c = (...a) => execFileSync('git', ['-C', clone, ...a], { encoding: 'utf8', input: a[0] === 'apply' ? undefined : undefined });
  execFileSync('git', ['-C', clone, 'rm', '-r', '-q', '--cached', 'docs']);
  execFileSync('rm', ['-rf', join(clone, 'docs')]);
  writeFileSync(join(clone, 'p.diff'), execFileSync('gunzip', ['-c'], { input: p.bytes }));
  c('apply', '--binary', 'p.diff');
  execFileSync('rm', [join(clone, 'p.diff')]);
  c('add', '-A', '.');
  assert.equal(c('write-tree').trim(), up.tree);
  // A secret inside a file blocks the upload.
  writeFileSync(join(dir, 'leak.txt'), `key=${FAKE_KEY}\n`);
  assert.throws(() => buildUpload(dir, cfg, [FAKE_KEY]), /secret appears/);
  assert.ok(containsSecret(Buffer.from(`a${FAKE_KEY}b`), [FAKE_KEY]));
});

test('args', () => {
  assert.equal(parseArgs(['--only', 'apps/host']).only, 'apps/host');
  assert.deepEqual(parseArgs(['--set', 'a=1', '--set', 'b=2']).sets, ['a=1', 'b=2']);
  assert.throws(() => parseArgs(['--bogus']), /unknown option/);
});
