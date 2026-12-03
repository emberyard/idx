#!/usr/bin/env node
// IDX-868: `pnpm check:remote` runs the full pull-request gate on throwaway Daytona boxes, from THIS worktree (uncommitted changes and
// untracked files included, .gitignore respected, no secrets, no node_modules). Boxes run in parallel as a normal user; this prints one
// line per finished step and a final PASS/FAIL table with the same step names as check:pr / CI, writes full logs to a run folder,
// appends one line to the run ledger, and ALWAYS deletes the boxes (also on failure, Ctrl-C and SIGTERM; retries; loud manual line).
//
//   pnpm check:remote                         full gate (checks, typecheck, build, smoke, all tests; renderer in shards)
//   pnpm check:remote --only apps/host        one package (typecheck + its tests), one box
//   pnpm check:remote --only apps/host/test/x.test.ts
//   options: --transport snapshot|upload  --refresh-snapshot  --no-refresh  --purpose <p>  --set key=value
//            --override-run-cap  --override-daily-cap  --dry-run  --no-queue
// Settings and guards: scripts/remote/config.mjs (one table). Docs: docs/DEVELOPING.md "Remote runs".
import { execFileSync, spawn } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PACKAGE_DIRS } from '../dev/check-pr-lib.mjs';
import { Fleet, makeRunDir } from './boxes.mjs';
import { loadConfig } from './config.mjs';
import { NoKeyError } from './credentials.mjs';
import { chooseProvider, openProvider } from './provider.mjs';
import { ovhCapacity } from './ovh.mjs';
import { appendLedger, readLedger } from './ledger.mjs';
import {
  budgetCheck, capacity, estimateCost, expectedSeconds, gatePlan, limitsFor, newRunId, onlyPlan, projectedHourlyUsd, scrubKeyShapes,
  spentToday, summaryLine, ticketFromBranch, ttlMinutesFor, usageRow, whoAmI,
} from './lib.mjs';
import { buildPatch, buildUpload, repoInfo, stageTree } from './payload.mjs';
import { buildSnapshot, chooseSnapshot, lockHash, worktreeLockHash } from './snapshot.mjs';
import { prepareSnapshot, prepareUpload, servePayload, FANOUT_PORT } from './transport.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export function parseArgs(argv) {
  const a = { provider: null, noFallback: false, sets: [], only: null, transport: null, refresh: false, noRefresh: false, purpose: null, overrideRun: false, overrideDaily: false, dryRun: false, queue: true, root: process.cwd() };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const val = () => { const v = argv[++i]; if (v === undefined) throw new Error(`${k} needs a value`); return v; };
    if (k === '--only') a.only = val();
    else if (k === '--provider') a.provider = val();
    else if (k === '--no-fallback') a.noFallback = true;
    else if (k === '--transport') a.transport = val();
    else if (k === '--refresh-snapshot') a.refresh = true;
    else if (k === '--no-refresh') a.noRefresh = true;
    else if (k === '--purpose') a.purpose = val();
    else if (k === '--set') a.sets.push(val());
    else if (k === '--override-run-cap') a.overrideRun = true;
    else if (k === '--override-daily-cap') a.overrideDaily = true;
    else if (k === '--dry-run') a.dryRun = true;
    else if (k === '--no-queue') a.queue = false;
    else if (k === '--root') a.root = val();
    else throw new Error(`unknown option ${k}`);
  }
  return a;
}

const out = (s) => process.stdout.write(`${scrubKeyShapes(s)}\n`);

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const cfg0 = loadConfig({ sets: args.sets });
  const provider = chooseProvider(args.provider, cfg0);
  const r = await runOnce(args, provider);
  // OVH could not even start the work (no key, no room after the queue wait, boxes would not come up): run it on Daytona instead.
  if (r?.fallback && provider === 'ovh' && !args.noFallback) {
    out(`check:remote  OVH unavailable (${r.fallback}); falling back to Daytona.`);
    process.exitCode = 0;
    await runOnce({ ...args, provider: 'daytona' }, 'daytona');
  } else if (r?.fallback) process.exitCode = r.exitCode ?? 2;
}

async function runOnce(args, provider) {
  const root = repoRoot(args.root);
  const cfg = loadConfig({ sets: args.sets });
  cfg.pnpmVersion = pnpmVersion(root);
  const ovh = provider === 'ovh';
  const lim = limitsFor(cfg, provider);
  let transport = args.transport ?? cfg.transport;
  if (ovh) transport = 'upload'; // OVH boxes start from the stock image + bootstrap; a warm Daytona snapshot does not exist there
  if (!['snapshot', 'upload'].includes(transport)) throw new Error(`--transport must be snapshot or upload, got ${transport}`);
  const repo = repoInfo(root);
  const who = whoAmI();
  const ticket = ticketFromBranch(repo.branch);
  const plan = args.only ? onlyPlan(args.only, PACKAGE_DIRS) : gatePlan(cfg, { versionBump: versionBumped(root) });
  const purpose = args.purpose ?? (args.only ? 'only' : 'gate');
  const history = readLedger(cfg.ledgerPath);
  const expected = expectedSeconds(cfg, purpose, history, provider);
  const ttl = ttlMinutesFor(cfg, expected.seconds);
  const nBoxes = plan.boxes.length;
  let hourly = projectedHourlyUsd(cfg, provider);
  let projectedUsd = 0;
  const project = () => { projectedUsd = nBoxes * ((expected.seconds + 60) / 3600) * hourly; };
  project(); // Projection uses the expected wall time plus a minute of create/teardown per box.
  const run = { id: newRunId(), ticket, agent: who.agent, purpose };

  out(`check:remote  run=${run.id}  branch=${repo.branch}  ticket=${ticket ?? '(none: name the branch feat/<KEY>-...)'}  transport=${transport}`);
  out(`check:remote  provider=${provider}${ovh ? ` flavor=${cfg.ovh.flavor}` : ''}`);
  out(`check:remote  ${nBoxes} box(es) x ${cfg.box.cpu} vCPU/${cfg.box.memoryGiB} GiB  expected ${Math.round(expected.seconds)}s (${expected.from})  ttl ${ttl} min  ${ovh ? 'est (before the live price is read) worst case' : ''} $${projectedUsd.toFixed(3)}${ovh ? '' : ` (list prices of ${cfg.ratesCheckedAt})`}`);
  if (!ticket) out('check:remote  WARNING: no ticket key in the branch name; the run is logged with ticket=none.');

  const base = { type: 'run', runId: run.id, who, ticket: ticket ?? null, repo: repo.repo, branch: repo.branch, commit: repo.commit, originMain: repo.originMain, purpose, mode: args.only ? `only ${args.only}` : 'gate', transport };

  let prov;
  try { prov = openProvider(cfg, provider, { log: out }); } catch (e) {
    if (!(e instanceof NoKeyError)) throw e;
    out(`\n${e.message}`);
    if (ovh && !args.noFallback) return { fallback: 'no OVH credentials', exitCode: 3 };
    try { appendLedger(cfg.ledgerPath, { ...base, provider, start: new Date().toISOString(), end: new Date().toISOString(), result: 'not-configured', boxes: [], cost: { usd: 0, boxSeconds: 0, unverified: false, label: 'nothing created' } }); } catch {}
    process.exit(3);
  }
  if (ovh) {
    const price = await prov.client.price();
    if (price.known) { hourly = price.hourlyUsd; project(); out(`check:remote  OVH price ${price.nativeHourly} ${price.currency}/h per box (+${price.taxRate}% tax) = $${hourly.toFixed(4)}/h; billed per ${price.billing}; run est $${projectedUsd.toFixed(3)}`); }
    else out(`check:remote  OVH price UNKNOWN (${price.reason}); the guards use the worst case $${hourly}/h, not zero`);
  }

  const spent = spentToday(history, new Date(), provider);
  const budget = budgetCheck(lim, { spent, projected: projectedUsd, override: args.overrideDaily || args.overrideRun });
  if (budget.message) out(`check:remote  ${budget.message}`);
  if (budget.level === 'daily-soft') appendLedger(cfg.ledgerPath, { type: 'notice', provider, level: 'daily-soft', runId: run.id, spentToday: spent, projectedUsd, message: budget.message });
  if (!budget.ok) {
    appendLedger(cfg.ledgerPath, { ...base, provider, start: new Date().toISOString(), end: new Date().toISOString(), result: `blocked-${budget.level}`, boxes: [], cost: { usd: 0, boxSeconds: 0, unverified: false, label: 'nothing created' } });
    process.exit(4);
  }
  if (args.dryRun) {
    for (const b of plan.boxes) out(`  box ${b.role}: ${b.steps.map((s) => s.name).join(' | ')}`);
    for (const s of plan.local) out(`  local: ${s.name}`);
    return;
  }

  run.dir = makeRunDir(cfg, run.id);
  const client = prov.client;
  const fleet = new Fleet({ client, cfg, run, log: out });
  const secrets = client.secrets;
  const t0 = Date.now();
  const startIso = new Date().toISOString();
  const entry = { ...base, provider, start: startIso, estimate: { seconds: Math.round(expected.seconds), from: expected.from, usd: Math.round(projectedUsd * 10000) / 10000, ttlMinutes: ttl } };
  const results = new Map(); // step name -> {ok, ms, where}
  const setup = {};
  const notes = [];
  let result = 'error';
  let errorMsg = null;
  let watchdog;
  // One way out, used by the normal end, the watchdog and Ctrl-C / SIGTERM: tear down, print the table, write the ledger line once.
  let finished = null;
  const finish = () => (finished ??= (async () => {
    const td = await fleet.teardown(result === 'error' ? 'error' : result.startsWith('aborted') ? result : 'done');
    const end = Date.now();
    const boxes = [...fleet.ledgerBoxes(), ...(fleet.snapshotBoxes ?? [])];
    const cost = estimateCost(cfg, boxes, end);
    const ordered = orderedResults(plan, results, result.startsWith('aborted'));
    // Final table.
    out(`\n${'-'.repeat(72)}`);
    for (const r of ordered) out(summaryLine(r.name, r.ok, r.ms, r.where));
    for (const r of ordered.filter((x) => x.ok === false)) {
      out(`\n--- ${r.name} [${r.where}] (last 30 lines; full log in ${run.dir}) ---\n${scrubKeyShapes(r.tail ?? r.error ?? '')}`);
    }
    const wall = (end - t0) / 1000;
    const setupS = Math.max(0, ...Object.values(setup).map((s) => (s.setupMs ?? 0) / 1000));
    const computeS = Math.max(0, ...Object.values(setup).map((s) => (s.computeMs ?? 0) / 1000));
    out(`\ncheck:remote ${result === 'pass' ? 'PASSED' : result === 'fail' ? `FAILED (${ordered.filter((r) => r.ok === false).length})` : result.startsWith('aborted') ? `ABORTED (${result.slice(8)})` : 'ERROR'}  wall ${wall.toFixed(1)}s (setup ${setupS.toFixed(1)}s + compute ${computeS.toFixed(1)}s)  ${boxes.length} box(es)  est $${cost.usd.toFixed(4)}${cost.unverified ? ' (UNVERIFIED: a box end time is unknown, charged to now)' : ''}  teardown ${td.failed.length ? 'FAILED' : 'ok'}`);
    out(`check:remote  logs: ${run.dir}`);
    const failedSteps = ordered.filter((r) => r.ok === false);
    const line = {
      ...entry, provider, usage: usageRow({ provider, boxes, purpose, ticket: ticket ?? null, agent: who.agent, setupSeconds: Math.round(setupS * 10) / 10, computeSeconds: Math.round(computeS * 10) / 10, cost, result, exitCode: result === 'pass' ? 0 : 1, teardown: td, start: startIso }), end: new Date(end).toISOString(), wallSeconds: Math.round(wall * 10) / 10, setupSeconds: Math.round(setupS * 10) / 10, computeSeconds: Math.round(computeS * 10) / 10,
      setup, steps: ordered.map((r) => ({ name: r.name, box: r.where, ok: r.ok, seconds: Math.round(r.ms / 100) / 10 })),
      boxes, cost, result, error: errorMsg, notes, teardown: td,
      actualVsEstimate: { seconds: Math.round(wall), estimateSeconds: entry.estimate.seconds, ratio: Math.round((wall / entry.estimate.seconds) * 100) / 100 },
      runDir: run.dir,
    };
    try { appendLedger(cfg.ledgerPath, line, secrets); } catch (e) { out(`check:remote  ledger write failed: ${e.message}`); }
    writeFileSync(join(run.dir, 'summary.json'), `${JSON.stringify(line, null, 2)}\n`);
    if (cost.usd > cfg.runCostCapUsd) out(`check:remote  NOTICE: this run cost about $${cost.usd.toFixed(3)}, above the per-run cap of $${cfg.runCostCapUsd}.`);
    // Keep the warm base current for the next run (background, own ledger line, never blocks this one).
    if (entry.snapshot && !entry.snapshot.fresh && !args.noRefresh && result !== 'error') backgroundRefresh(root, out);
  })());
  fleet.abortHook = async (sig) => { result = `aborted-${sig}`; await finish(); };
  try {
    // 1. Payload (on this Mac).
    let payload;
    let snapshotName = null;
    let tpt = transport;
    if (tpt === 'snapshot') {
      try {
        const sel = await pickSnapshot({ fleet, cfg, root, repo, args, out });
        if (sel) {
          payload = buildPatch(root, cfg, secrets, stageTree(root, cfg, sel.commit).tree);
          snapshotName = sel.name;
          entry.snapshot = { name: sel.name, baseCommit: sel.commit, fresh: sel.fresh, builtNow: sel.builtNow ?? false, buildMs: sel.buildMs ?? null };
          if (payload.rawBytes > 64 << 20) { notes.push('patch over 64 MB; used upload instead'); tpt = 'upload'; }
        } else tpt = 'upload';
      } catch (e) {
        notes.push(`snapshot path failed (${e.message.split('\n')[0]}); fell back to upload`);
        out(`check:remote  snapshot path failed, falling back to upload: ${e.message.split('\n')[0]}`);
        tpt = 'upload';
      }
    }
    if (tpt === 'upload') payload = buildUpload(root, cfg, secrets);
    entry.transport = tpt;
    entry.tree = payload.tree;
    entry.payload = { bytes: payload.bytes.length, rawBytes: payload.rawBytes, sha256: payload.sha256, files: payload.files, changedFiles: payload.changed?.length ?? null, lockfileChanged: payload.lockfileChanged ?? null, packMs: payload.packMs };
    out(`check:remote  payload ${tpt === 'snapshot' ? `patch ${(payload.bytes.length / 1024).toFixed(1)} KB (${payload.changed.length} file(s) vs base)` : `${(payload.bytes.length / 1e6).toFixed(1)} MB packed`}  tree ${payload.tree.slice(0, 12)}  in ${(payload.packMs / 1000).toFixed(1)}s`);

    // 2. Capacity: our limit and the live org quota; queue instead of failing.
    const cap = await waitForCapacity({ client, cfg: lim, provider, need: nBoxes, queue: args.queue, out, runId: run.id });
    entry.queuedSeconds = cap.queuedSeconds;

    // 3. Watchdog: never outlive the TTL even if something here hangs.
    watchdog = setTimeout(() => { out(`check:remote  WATCHDOG: run exceeded its ${ttl} min TTL; tearing down.`); result = 'aborted-watchdog'; finish().finally(() => process.exit(124)); }, ttl * 60_000);

    // 4. Local steps run while boxes start.
    const localDone = runLocal(plan.local, { root, repo, ticket }).then((rs) => rs.forEach((r) => { results.set(r.name, r); out(summaryLine(r.name, r.ok, r.ms, 'local')); }));

    // 5. Boxes in parallel; steps in order on each box. Upload fan-out: the first box is the seed, the rest fetch from it.
    const fanout = !ovh && tpt === 'upload' && cfg.uploadFanout && nBoxes > 1;
    let resolveUrl;
    let rejectUrl;
    const seedUrl = new Promise((res, rej) => { resolveUrl = res; rejectUrl = rej; });
    seedUrl.catch(() => {});
    let served = null;
    const seedFn = async (rec) => {
      try { served = await servePayload(fleet, rec); served.boxId = rec.id; resolveUrl(served.url); } catch (e) { rejectUrl(e); notes.push(`fan-out seed failed (${e.message}); boxes uploaded directly`); }
    };
    await Promise.all(plan.boxes.map(async (b, i) => {
      const s = { role: b.role };
      setup[b.role] = s;
      let rec;
      try {
        rec = await fleet.create({ role: b.role, purpose, snapshot: tpt === 'snapshot' ? snapshotName : undefined, ttlMinutes: ttl });
        s.createMs = rec.createMs;
        if (rec.timings) { s.instanceActiveMs = rec.timings.bootMs; s.bootstrapMs = rec.timings.bootstrapMs; }
        const opts = !fanout ? {} : i === 0 ? { seed: seedFn } : { fetchFrom: seedUrl };
        Object.assign(s, tpt === 'snapshot' ? await prepareSnapshot(fleet, rec, payload) : await prepareUpload(fleet, rec, payload, opts));
        s.setupMs = Date.now() - Date.parse(rec.createdAt);
      } catch (e) {
        if (fanout && i === 0) rejectUrl(e);
        s.error = scrubKeyShapes(fleet.scrub(e.message));
        if (rec) s.setupMs = Date.now() - Date.parse(rec.createdAt);
        for (const st of b.steps) { results.set(st.name, { name: st.name, ok: false, ms: 0, where: b.role, tail: `box setup failed: ${s.error}` }); out(summaryLine(st.name, false, 0, `${b.role}: setup failed`)); }
        return;
      }
      let compute = 0;
      for (const st of b.steps) {
        const r = await fleet.step(rec, st.name, st.cmd, { timeoutSec: Math.max(300, ttl * 60 - 60) });
        compute += r.ms;
        results.set(st.name, { name: st.name, ok: r.ok, ms: r.ms, where: b.role, tail: r.tail, error: r.error });
        out(summaryLine(st.name, r.ok, r.ms, b.role));
      }
      s.computeMs = compute;
    }));
    await localDone;
    if (served) await client.expireSignedPreviewUrl(served.boxId, FANOUT_PORT, served.token).catch(() => {});
    entry.fanout = fanout ? { seed: plan.boxes[0].role, fetched: Object.values(setup).filter((x) => x.fetchedFromSeed).length } : null;
    const failed = [...results.values()].filter((r) => r.ok === false);
    result = failed.length ? 'fail' : 'pass';
  } catch (e) {
    errorMsg = scrubKeyShapes(e.message);
    out(`check:remote  ERROR: ${errorMsg}`);
  } finally {
    clearTimeout(watchdog);
    await finish();
    process.exitCode = result === 'pass' ? 0 : 1;
  }
  // Nothing ran on the boxes (no room after the short OVH queue, bootstrap failed, create refused): the caller may use Daytona instead.
  const anyRan = [...results.values()].some((r) => r.where !== 'local' && !String(r.tail ?? '').startsWith('box setup failed') && r.tail !== 'did not run');
  if (ovh && result !== 'pass' && !anyRan) return { fallback: errorMsg ?? Object.values(setup).find((x) => x.error)?.error ?? 'boxes did not come up', exitCode: 2 };
  return {};
}

async function pickSnapshot({ fleet, cfg, root, repo, args, out }) {
  const snaps = await fleet.client.listSnapshots(cfg.snapshotPrefix);
  const lock = worktreeLockHash(root, (p) => readFileSync(p));
  const mainLock = lockHash(root, 'origin/main');
  let sel = args.refresh ? { snap: null } : chooseSnapshot(cfg, snaps, { originMain12: repo.originMain.slice(0, 12), lock });
  if (!sel.snap || (!sel.lockMatch && mainLock === lock)) {
    // No usable base, or one whose lockfile differs while origin/main has ours: build origin/main's now (about 2 min, once).
    out('check:remote  no warm base for this lockfile; building one from origin/main (once, about 2-3 min)...');
    const t0 = Date.now();
    // Its own fleet and run folder, so its builder box is deleted the moment the snapshot exists.
    const srun = { ...fleet.run, id: `${fleet.run.id}-s`, purpose: 'snapshot' };
    srun.dir = makeRunDir(cfg, srun.id);
    const sfleet = new Fleet({ client: fleet.client, cfg, run: srun, log: out });
    let b;
    try { b = await buildSnapshot({ fleet: sfleet, cfg, root, log: out }); } finally {
      await sfleet.teardown('snapshot built');
      fleet.snapshotBoxes = sfleet.ledgerBoxes();
    }
    return { name: b.name, commit: b.commit, fresh: true, builtNow: true, buildMs: Date.now() - t0 };
  }
  const commit12 = sel.snap.meta.commit12;
  const commit = resolveCommit(root, commit12);
  if (!commit) return null; // base commit not in this clone: upload instead
  if (!sel.fresh) out(`check:remote  warm base is ${commit12} (origin/main is ${repo.originMain.slice(0, 12)}); the patch carries the difference and the box's tree hash is checked${sel.lockMatch ? '' : '; lockfile differs, boxes will install'}`);
  return { name: sel.snap.name, commit, fresh: sel.fresh };
}

async function waitForCapacity({ client, cfg, provider = 'daytona', need, queue, out, runId }) {
  const t0 = Date.now();
  let lastSay = 0;
  for (;;) {
    let usage = null;
    let ourRunning = 0;
    let ovhQuota = null;
    try { usage = await client.usage(); ovhQuota = usage?.ovhQuota ?? null; } catch {}
    try { ourRunning = (await client.listSandboxes(provider === 'ovh' ? undefined : { project: 'idx' })).filter((s) => !['destroyed', 'destroying', 'stopped', 'archived'].includes(String(s.state))).length; } catch {}
    const cap = provider === 'ovh' ? ovhCapacity(cfg, { quota: ovhQuota, ourRunning, need }) : capacity(cfg, { usage, region: cfg.target, ourRunning, need });
    if (cap.canStart >= need) {
      if (lastSay) out(`check:remote  capacity free after ${Math.round((Date.now() - t0) / 1000)}s in the queue`);
      return { ...cap, queuedSeconds: lastSay ? Math.round((Date.now() - t0) / 1000) : 0 };
    }
    if (!queue) throw new Error(`not enough room: need ${need} box(es), ${cap.canStart} can start now (${cap.note}; our running ${ourRunning}/${cfg.maxConcurrentBoxes})`);
    if (Date.now() - t0 > cfg.queueWaitMaxMin * 60_000) throw new Error(`waited ${cfg.queueWaitMaxMin} min in the queue for ${need} box(es); giving up (${cap.note})`);
    if (Date.now() - lastSay > 60_000) {
      out(`check:remote  QUEUED (run ${runId}): need ${need} box(es), room for ${cap.canStart} (${cap.note}; ours running ${ourRunning}/${cfg.maxConcurrentBoxes}); checking every 15s`);
      lastSay = Date.now();
    }
    await sleep(15_000);
  }
}

async function runLocal(steps, { root, repo, ticket }) {
  const rs = [];
  for (const s of steps) {
    const t0 = Date.now();
    const r = await new Promise((resolve) => {
      const chunks = [];
      const c = spawn(process.execPath, s.cmd.split(' ').slice(1), { cwd: root });
      c.stdout.on('data', (d) => chunks.push(String(d)));
      c.stderr.on('data', (d) => chunks.push(String(d)));
      c.on('close', (code) => resolve({ ok: code === 0, tail: chunks.join('').trim().split('\n').slice(-30).join('\n') }));
    });
    rs.push({ name: s.name, ok: r.ok, ms: Date.now() - t0, where: 'local', tail: r.tail });
  }
  return rs;
}

function orderedResults(plan, results, aborted = false) {
  const names = [...plan.local.map((s) => s.name), ...plan.boxes.flatMap((b) => b.steps.map((s) => s.name))];
  // A step that never ran is a failure, unless the run was stopped on purpose (then it is listed as not run).
  return names.map((n) => results.get(n) ?? { name: n, ok: aborted ? 'skip' : false, ms: 0, where: aborted ? 'not run: stopped' : '-', tail: 'did not run' });
}

function backgroundRefresh(root, out) {
  const c = spawn(process.execPath, [join(HERE, 'snapshot-cli.mjs'), 'build', '--quiet', '--root', root], { detached: true, stdio: 'ignore' });
  c.unref();
  out(`check:remote  refreshing the warm base to origin/main in the background (pid ${c.pid}); see the ledger`);
}

function repoRoot(dir) {
  let d = dir;
  for (;;) {
    if (existsSync(join(d, 'pnpm-workspace.yaml'))) return d;
    const up = dirname(d);
    if (up === d) throw new Error('check:remote: run it inside the repo');
    d = up;
  }
}
function pnpmVersion(root) {
  try { return /pnpm@([\d.]+)/.exec(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).packageManager)?.[1] ?? null; } catch { return null; }
}
const git = (root, args) => execFileSync('git', ['-C', root, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] });
function versionBumped(root) {
  try { return readFileSync(join(root, 'package.json'), 'utf8') !== git(root, ['show', 'origin/main:package.json']); } catch { return false; }
}
function resolveCommit(root, short) {
  try { return git(root, ['rev-parse', '--verify', '--quiet', `${short}^{commit}`]).trim() || null; } catch { return null; }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  main().catch((e) => { out(`check:remote: ${e.message}`); process.exit(2); });
}
