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
  const files = [...readdirSync(HERE).filter((f) => f.endsWith('.mjs')), ...readdirSync(join(HERE, 'report')).map((f) => join('report', f)), '../../docs/DEVELOPING.md'];
  for (const f of files) assert.doesNotMatch(readFileSync(join(HERE, f), 'utf8').replaceAll(FAKE_KEY, ''), /dtn_[0-9a-f]{64}/, f);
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
  for (const n of ['changelog has entry for version', 'README version matches package.json', 'no personal strings in shipped source', 'fake CLIs match captures', 'phone protocol compatible', 'changelog fragments valid']) {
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

test('sweep: past ttl, no ttl, dead run marked; live and destroyed kept', async () => {
  const { sweepReason } = await import('./sweep.mjs');
  const now = Date.parse('2026-11-04T12:00:00Z');
  const b = (labels, extra = {}) => ({ state: 'started', createdAt: '2026-11-04T11:00:00Z', labels, ...extra });
  assert.match(sweepReason(b({ ttl: '2026-11-04T11:59:00Z', run: 'r' }), { now }), /past its ttl/);
  assert.equal(sweepReason(b({ run: 'r' }), { now }), 'no ttl label');
  assert.match(sweepReason(b({ ttl: '2026-11-04T13:00:00Z', run: 'r' }), { now, liveRun: () => false }), /no longer running/);
  assert.equal(sweepReason(b({ ttl: '2026-11-04T13:00:00Z', run: 'r' }), { now, liveRun: () => true }), null);
  assert.equal(sweepReason(b({ ttl: '2026-11-04T13:00:00Z', run: 'r' }), { now, liveRun: () => null }), null, 'a run from another machine is left to its ttl');
  assert.equal(sweepReason(b({ ttl: '2026-11-04T11:00:00Z' }, { state: 'destroyed' }), { now }), null);
});

test('report: totals, groups, saved time and teardown problems from ledger lines', async () => {
  const { aggregate, repoKitSpec } = await import('./report.mjs');
  const run = (o) => ({ type: 'run', start: '2026-11-04T10:00:00Z', end: '2026-11-04T10:04:00Z', who: { agent: 'a1' }, boxes: [{}, {}], ...o });
  const entries = [
    run({ runId: '1', purpose: 'gate', ticket: 'IDX-1', result: 'pass', wallSeconds: 200, setupSeconds: 40, computeSeconds: 150, cost: { usd: 0.1, boxSeconds: 1200 }, transport: 'upload', setup: { a: { setupMs: 40000 } } }),
    run({ runId: '2', purpose: 'gate', ticket: 'IDX-1', result: 'fail', wallSeconds: 300, cost: { usd: 0.2, boxSeconds: 1500 }, steps: [{ name: 'build', ok: false }] }),
    run({ runId: '3', purpose: 'box', ticket: null, result: 'pass', wallSeconds: 60, cost: { usd: 0.01, boxSeconds: 60, unverified: true }, teardown: { failed: ['x'], leftover: [] } }),
    { type: 'notice', level: 'daily-soft', message: 'n' },
  ];
  const A = aggregate(entries, cfg, new Date('2026-11-04T12:00:00Z'));
  assert.equal(A.totals.runs, 3);
  assert.equal(A.totals.usd, 0.31);
  assert.equal(A.totals.deletesFailed, 1);
  assert.equal(A.byTicket.find((g) => g.key === 'IDX-1').runs, 2);
  assert.equal(A.byTicket.find((g) => g.key === 'none').runs, 1);
  assert.equal(A.gate.medianWall, 200);
  assert.equal(A.gate.savedPerRun, cfg.baselines.githubGateSeconds - 200);
  assert.deepEqual(A.failures.map((f) => f.what), ['build']);
  assert.equal(A.problems.length, 1);
  assert.equal(A.notices.length, 1);
  const spec = repoKitSpec(A);
  assert.equal(spec.title, 'Remote check runs');
});

test('parity: the gate runs the same commands as the CI workflow', () => {
  const ci = readFileSync(join(HERE, '../../.github/workflows-mac/ci.yml'), 'utf8');
  const cmds = gatePlan(cfg).boxes.flatMap((b) => b.steps.map((s) => s.cmd));
  for (const c of ["pnpm -r --if-present --filter '!@idx/renderer' test", 'pnpm typecheck', 'pnpm build', 'node scripts/headless/smoke.mjs', 'node scripts/release-notes.ts --check', 'node scripts/check-readme-version.mjs', 'node scripts/check-personal-strings.mjs', 'pnpm drift:fakes', 'node scripts/compat/snapshot.mjs --check']) {
    assert.ok(ci.includes(c), `ci.yml still runs: ${c}`);
    assert.ok(cmds.includes(c), `the remote gate runs: ${c}`);
  }
  assert.ok(ci.includes('pnpm --filter @idx/renderer exec vitest run')); // ticket 1386: one runner, so the whole renderer suite in one step
  assert.ok(cmds.includes('pnpm --filter @idx/renderer exec vitest run --shard=1/4'));
});

// ---- IDX-1623: OVH provider ----
import { createOvhClient, nameFor, ovhCapacity, parseName, priceFromCatalog, userData } from './ovh.mjs';
import { resolveOvhCredentials } from './credentials.mjs';
import { limitsFor, usageRow } from './lib.mjs';
import { chooseProvider } from './provider.mjs';
import { formatRows, funding, summarize } from './usage.mjs';

const OVH_SECRETS = { appKey: 'AK'.repeat(8), appSecret: 'AS'.repeat(16), consumerKey: 'CK'.repeat(16), projectId: 'p'.repeat(32) };
const CATALOG = { locale: { currencyCode: 'INR', subsidiary: 'XX', taxRate: 18 }, addons: [{ planCode: 'c3-8.consumption', consumptionConfiguration: { prorataUnit: 'second' }, pricings: [{ capacities: ['consumption'], price: 926000000 }] }] };

/** A fake OVH API that refuses wrong shapes: every route checks the signature header shape and the body fields. */
function fakeOvh({ instances = [], quota = null } = {}) {
  const calls = [];
  const live = new Map(instances.map((i) => [i.id, i]));
  const fetchImpl = async (url, init = {}) => {
    const u = new URL(url);
    const path = u.pathname.replace('/1.0', '');
    const method = init.method ?? 'GET';
    calls.push(`${method} ${path}`);
    const ok = (data, status = 200) => ({ ok: status < 400, status, text: async () => (typeof data === 'string' ? data : JSON.stringify(data)) });
    if (path === '/auth/time') return ok(String(Math.floor(Date.now() / 1000)));
    const h = init.headers ?? {};
    if (!/^\$1\$[0-9a-f]{40}$/.test(h['X-Ovh-Signature'] ?? '') || !h['X-Ovh-Application'] || !h['X-Ovh-Consumer'] || !h['X-Ovh-Timestamp']) return ok({ message: 'bad signature headers' }, 403);
    const P = `/cloud/project/${OVH_SECRETS.projectId}`;
    if (path === '/me') return ok({ ovhSubsidiary: 'XX' });
    if (path === '/order/catalog/public/cloud') return ok(CATALOG);
    if (path === `${P}/quota`) return ok(quota ?? [{ region: 'GRA11', instance: { maxInstances: 100, usedInstances: live.size, maxCores: 128, usedCores: live.size * 4, maxRam: 1015808, usedRAM: 0 } }]);
    if (path === `${P}/flavor`) return ok([{ id: 'fl1', name: 'c3-8', vcpus: 4, ram: 8192, disk: 100, available: true, osType: 'linux' }]);
    if (path === `${P}/image`) return ok([{ id: 'im1', name: 'Ubuntu 24.04', status: 'active', visibility: 'public', user: 'ubuntu' }]);
    if (path === `${P}/network/public`) return ok([{ id: 'net1', regions: [{ region: 'GRA11', status: 'ACTIVE' }] }]);
    if (path === `${P}/instance` && method === 'POST') {
      const b = JSON.parse(init.body);
      for (const k of ['name', 'region', 'flavorId', 'imageId', 'userData']) if (typeof b[k] !== 'string' || !b[k]) return ok({ message: `missing ${k}` }, 400);
      if (!Array.isArray(b.networks) || typeof b.networks[0]?.networkId !== 'string') return ok({ message: 'networks must be [{networkId}]' }, 400);
      if ('sshKey' in b || 'labels' in b || 'tags' in b) return ok({ message: 'unknown field' }, 400);
      const inst = { id: `i${live.size + 1}`, name: b.name, region: b.region, status: 'ACTIVE', created: new Date().toISOString(), ipAddresses: [{ ip: '192.0.2.10', type: 'public', version: 4 }], flavor: { vcpus: 4, ram: 8192, disk: 100, name: 'c3-8' } };
      live.set(inst.id, inst);
      return ok(inst);
    }
    if (path === `${P}/instance` && method === 'GET') return ok([...live.values()]);
    const m = path.match(new RegExp(`^${P}/instance/([^/]+)$`));
    if (m) {
      const i = live.get(m[1]);
      if (!i) return ok({ message: 'not found' }, 404);
      if (method === 'DELETE') { live.delete(m[1]); return ok('', 200); }
      return ok(i);
    }
    return ok({ message: `unexpected ${method} ${path}` }, 404);
  };
  return { fetchImpl, calls, live };
}
const ovhCfg = () => loadConfig({ file: noFile, env: {} });
const sshOk = async (_rec, remote) => ({ code: 0, out: Buffer.from(remote.join(' ').includes('idx-ready') ? 'ready\n' : ''), err: Buffer.alloc(0) });
const mkClient = (api, extra = {}) => createOvhClient({ ...OVH_SECRETS, apiBase: 'https://ovh.invalid/1.0', cfg: ovhCfg(), fetchImpl: api.fetchImpl, sshRun: sshOk, ...extra });

test('ovh: names carry the labels and round-trip; foreign names are never ours', () => {
  const labels = { ticket: 'IDX-1623', agent: 'ovh-remote', purpose: 'gate', run: '20261203-0843-ab12', role: 'shard1' };
  const n = nameFor(labels, 1796000000);
  assert.match(n, /^idx--IDX-1623--ovh-remote--gate--20261203-0843-ab12--shard1--1796000000$/);
  assert.deepEqual(parseName(n), { project: 'idx', ...labels, ttl: new Date(1796000000 * 1000).toISOString().replace(/\.000Z$/, 'Z') });
  assert.equal(parseName('other-project-box'), null);
  assert.equal(parseName('idx--too--few'), null);
  assert.equal(parseName(nameFor({ ...labels, agent: 'a--b' }, 1)).agent, 'a-b', 'a separator inside a value cannot break the parse');
});

test('ovh: price from the live catalog, tax included; a missing price or rate is unknown, never zero', () => {
  const fx = { perUsd: { INR: 100 }, checkedAt: '2026-12-03' };
  const p = priceFromCatalog(CATALOG, 'c3-8.consumption', fx);
  assert.equal(p.known, true);
  assert.equal(p.nativeHourly, 9.26);
  assert.ok(Math.abs(p.hourlyUsd - (9.26 * 1.18) / 100) < 1e-9);
  assert.equal(p.billing, 'second');
  assert.equal(priceFromCatalog(CATALOG, 'nope.consumption', fx).known, false);
  assert.equal(priceFromCatalog(CATALOG, 'c3-8.consumption', { perUsd: {}, checkedAt: 'x' }).known, false);
  assert.equal(priceFromCatalog(null, 'c3-8.consumption', fx).known, false);
});

test('ovh: capacity from the live per-region quota; 30 boxes of 4 vCPU fit one region at 128 cores; unknown quota is not "plenty"', () => {
  const cfg = ovhCfg();
  const q = (used) => [{ region: 'GRA11', instance: { maxInstances: 100, usedInstances: used / 4, maxCores: 128, usedCores: used, maxRam: 1015808, usedRAM: 0 } }];
  assert.equal(ovhCapacity(cfg, { quota: q(0), need: 30 }).canStart, 30);
  assert.equal(ovhCapacity(cfg, { quota: q(0), need: 40 }).canStart, 30, 'our own 30-box limit');
  assert.equal(ovhCapacity({ ...cfg, ovh: { ...cfg.ovh, maxConcurrentBoxes: 100 } }, { quota: q(0), need: 40 }).canStart, 32, '128 cores / 4 vCPU in GRA11');
  assert.equal(ovhCapacity(cfg, { quota: q(124), need: 6 }).canStart, 1);
  const two = [...q(0), { region: 'DE1', instance: { maxInstances: 100, usedInstances: 0, maxCores: 128, usedCores: 0, maxRam: 1015808, usedRAM: 0 } }];
  assert.equal(ovhCapacity({ ...cfg, ovh: { ...cfg.ovh, maxConcurrentBoxes: 100 } }, { quota: two, need: 60 }).canStart, 60, 'spread over two regions');
  const unk = ovhCapacity(cfg, { quota: null, ourRunning: 25, need: 30 });
  assert.equal(unk.quotaKnown, false);
  assert.equal(unk.canStart, 5);
});

test('ovh: credentials are checked by length; env first; command JSON; clear message', () => {
  const cfg = ovhCfg();
  assert.throws(() => resolveOvhCredentials(cfg, { env: {} }), (e) => e instanceof NoKeyError && /OVH is not set up/.test(e.message));
  assert.throws(() => resolveOvhCredentials(cfg, { env: { OVH_APPLICATION_KEY: 'x' } }), /missing or too short/);
  const env = { OVH_APPLICATION_KEY: OVH_SECRETS.appKey, OVH_APPLICATION_SECRET: OVH_SECRETS.appSecret, OVH_CONSUMER_KEY: OVH_SECRETS.consumerKey, OVH_PROJECT_ID: OVH_SECRETS.projectId };
  assert.equal(resolveOvhCredentials(cfg, { env }).apiBase, cfg.ovh.apiBase);
  const viaCmd = resolveOvhCredentials({ ...cfg, ovhKeyCommand: ['x'] }, { env: {}, run: () => JSON.stringify({ application_key: OVH_SECRETS.appKey, application_secret: OVH_SECRETS.appSecret, consumer_key: OVH_SECRETS.consumerKey, project_id: OVH_SECRETS.projectId, api_base: 'https://x.invalid/1.0' }) });
  assert.equal(viaCmd.apiBase, 'https://x.invalid/1.0');
  assert.throws(() => resolveOvhCredentials({ ...cfg, ovhKeyCommand: ['x'] }, { env: {}, run: () => '' }), NoKeyError, 'empty output is not "found"');
});

test('ovh: create sends the documented shape, list returns only our names, delete refuses foreign instances', async () => {
  const api = fakeOvh({ instances: [{ id: 'other', name: 'other-project-box', status: 'ACTIVE', region: 'BHS5' }] });
  const client = mkClient(api);
  const labels = { project: 'idx', ticket: 'IDX-1623', agent: 'ovh-remote', purpose: 'only', run: 'r1', role: 'only', ttl: new Date(Date.now() + 600_000).toISOString() };
  const sb = await client.createSandbox({ name: 'x', labels, ttlMinutes: 10 });
  assert.equal(sb.state, 'started');
  assert.equal(sb.cpu, 4);
  assert.equal(sb.region, 'GRA11');
  assert.ok(sb.hourlyUsd > 0 && sb.priceInfo.known);
  const mine = await client.listSandboxes({ run: 'r1' });
  assert.deepEqual(mine.map((x) => x.id), [sb.id]);
  assert.equal(mine[0].labels.ticket, 'IDX-1623');
  assert.deepEqual((await client.listSandboxes()).map((x) => x.id), [sb.id], 'the foreign instance is invisible');
  await assert.rejects(() => client.deleteSandbox('other'), /refusing to delete/);
  assert.ok(api.live.has('other'), 'the foreign instance is untouched');
  assert.equal(await client.deleteSandbox(sb.id), 'deleted');
  assert.equal(await client.deleteSandbox(sb.id), 'gone');
  assert.ok(!api.calls.some((c) => c === 'DELETE /cloud/project/' + OVH_SECRETS.projectId + '/instance/other'));
  assert.ok(api.calls.every((c) => !/sshkey/.test(c)), 'no ssh key object is created in the account');
});

test('ovh: a rejected create and a no-secret-in-errors guarantee', async () => {
  const api = fakeOvh();
  const bad = async (url, init) => { const r = await api.fetchImpl(url, init); return String(url).endsWith('/instance') && init?.method === 'POST' ? { ok: false, status: 400, text: async () => `bad ${OVH_SECRETS.consumerKey}` } : r; };
  const client = mkClient(api, { fetchImpl: bad });
  await assert.rejects(() => client.createSandbox({ name: 'x', labels: { ticket: 't', agent: 'a', purpose: 'p', run: 'r', role: 'o', ttl: new Date(Date.now() + 1e5).toISOString() }, ttlMinutes: 5 }), (e) => /400/.test(e.message) && !e.message.includes(OVH_SECRETS.consumerKey));
});

test('ovh: the cloud-init holds the throw-away public key only; no token, no secret', () => {
  const ud = userData({ publicKey: 'ssh-ed25519 AAAA throwaway', user: 'ubuntu', nodeMajor: 22, pnpmVersion: '10.0.0' });
  assert.match(ud, /^#cloud-config/);
  assert.match(ud, /ssh-ed25519 AAAA throwaway/);
  assert.match(ud, /idx-ready/);
  assert.doesNotMatch(ud, /OVH_|token|secret|CONSUMER|PRIVATE/i);
});

test('usage row: missing data is "unknown", never 0; deleted reflects the teardown', () => {
  const r = usageRow({ provider: 'ovh', boxes: [], purpose: 'gate', ticket: 'IDX-1', agent: 'a', cost: undefined, result: 'error', start: '2026-12-03T00:00:00Z' });
  assert.equal(r.estCostUsd, 'unknown');
  assert.equal(r.billedBoxSeconds, 'unknown');
  assert.equal(r.region, 'unknown');
  assert.equal(r.deleted, 'unknown');
  const b = [{ start: '2026-12-03T00:00:00Z', end: '2026-12-03T00:05:00Z', cpu: 4, hourlyUsd: 0.12, region: 'GRA11', flavor: 'c3-8', priceSource: 'catalog' }];
  const ok = usageRow({ provider: 'ovh', boxes: b, purpose: 'only', ticket: 'IDX-1', agent: 'a', setupSeconds: 40, computeSeconds: 90, cost: { usd: 0.01 }, result: 'pass', exitCode: 0, teardown: { failed: [], leftover: [] }, start: '2026-12-03T00:00:00Z' });
  assert.equal(ok.billedBoxSeconds, 300);
  assert.equal(ok.vcpu, 4);
  assert.equal(ok.deleted, 'yes');
  assert.equal(usageRow({ provider: 'ovh', boxes: b, teardown: { failed: ['x'], leftover: [] } }).deleted, 'NO');
});

test('usage report: per day and provider, unknowns kept visible, balance funding is a plain division', () => {
  const now = new Date('2026-12-03T12:00:00Z');
  const entries = [
    { type: 'run', provider: 'ovh', start: '2026-12-03T01:00:00Z', result: 'pass', cost: { usd: 0.05, boxSeconds: 600 }, usage: { billedBoxSeconds: 600, estCostUsd: 0.05, deleted: 'yes' } },
    { type: 'run', provider: 'ovh', start: '2026-12-03T02:00:00Z', result: 'fail', cost: { usd: 0.02, boxSeconds: 60 }, usage: { billedBoxSeconds: 'unknown', estCostUsd: 0.02, deleted: 'NO' }, teardown: { failed: ['i1'] } },
    { type: 'run', start: '2026-12-03T03:00:00Z', result: 'pass', cost: { usd: 0.2, boxSeconds: 1200 } },
    { type: 'run', start: '2026-10-01T03:00:00Z', result: 'pass', cost: { usd: 9, boxSeconds: 1 } },
    { type: 'notice' },
  ];
  const rows = summarize(entries, { days: 14, now });
  assert.deepEqual(rows.map((r) => `${r.day} ${r.provider} ${r.runs} ${r.failures} ${r.left}`), ['2026-12-03 daytona 1 0 0', '2026-12-03 ovh 2 1 1']);
  assert.match(formatRows(rows), /unknown/);
  assert.deepEqual(funding({ balanceUsd: 1000, expires: '2027-03-06T00:00:00Z', medianRunUsd: 0.1, now }), { runs: 10000, daysLeft: 92, perDay: 108 });
  assert.equal(funding({ balanceUsd: 1000, expires: '2027-03-06T00:00:00Z', medianRunUsd: 0, now }), null);
});

test('providers: daytona is the default; ovh has its own caps and the shipped config holds no account detail', () => {
  const cfg = ovhCfg();
  assert.equal(chooseProvider(null, cfg), 'daytona');
  assert.equal(chooseProvider('ovh', cfg), 'ovh');
  assert.throws(() => chooseProvider('aws', cfg), /--provider/);
  assert.equal(limitsFor(cfg, 'ovh').dailyHardUsd, cfg.ovh.dailyHardUsd);
  assert.equal(limitsFor(cfg, 'daytona'), cfg);
  const src = readFileSync(join(HERE, 'config.mjs'), 'utf8') + readFileSync(join(HERE, 'ovh.mjs'), 'utf8');
  assert.doesNotMatch(src, /\b[0-9a-f]{32}\b|\b[a-z]{2}\d{5,}-ovh\b|@[\w-]+\.[a-z]{2,}|\/Users\/|\/home\//);
  assert.equal(loadConfig({ file: noFile, env: { IDX_REMOTE_PROVIDER: 'ovh' } }).provider, 'ovh');
});
