#!/usr/bin/env node
// IDX-868: `pnpm remote:snapshot build|list|prune [--root <repo>] [--quiet]`. Builds the warm base for check:remote from origin/main
// (no GitHub credentials: the tree is uploaded), lists ours, and prunes all but the newest `snapshotKeep`. One build at a time per
// machine (a lock file in the runs folder). Every build appends a ledger line with its boxes, time and estimated cost.
import { closeSync, mkdirSync, openSync, readFileSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { Fleet, makeRunDir } from './boxes.mjs';
import { loadConfig } from './config.mjs';
import { NoKeyError, resolveCredentials } from './credentials.mjs';
import { createClient } from './daytona.mjs';
import { appendLedger } from './ledger.mjs';
import { estimateCost, newRunId, scrubKeyShapes, whoAmI } from './lib.mjs';
import { repoInfo } from './payload.mjs';
import { buildSnapshot, chooseSnapshot, parseSnapshotName, pruneSnapshots } from './snapshot.mjs';

const argv = process.argv.slice(2);
const cmd = argv[0] ?? 'list';
const quiet = argv.includes('--quiet');
const root = argv.includes('--root') ? argv[argv.indexOf('--root') + 1] : process.cwd();
const out = (s) => { if (!quiet) process.stdout.write(`${scrubKeyShapes(s)}\n`); };

const cfg = loadConfig();
cfg.pnpmVersion = /pnpm@([\d.]+)/.exec(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).packageManager ?? '')?.[1] ?? null;
let creds;
try { creds = resolveCredentials(cfg); } catch (e) { if (e instanceof NoKeyError) { out(e.message); process.exit(3); } throw e; }
const client = createClient({ ...creds, target: cfg.target });

if (cmd === 'list') {
  const repo = repoInfo(root);
  for (const s of (await client.listSnapshots(cfg.snapshotPrefix)).filter((x) => parseSnapshotName(cfg, x.name))) {
    out(`${s.state.padEnd(10)} ${s.name}  ${s.createdAt}  ${s.size ? `${Number(s.size).toFixed(2)} GB` : ''}${s.name.includes(repo.originMain.slice(0, 12)) ? '  <- origin/main' : ''}`);
  }
} else if (cmd === 'prune') {
  const r = await pruneSnapshots(client, cfg, { dryRun: !argv.includes('--yes') });
  out(`kept: ${r.kept.join(', ') || '-'}\n${argv.includes('--yes') ? 'deleted' : 'would delete (add --yes)'}: ${r.dropped.join(', ') || '-'}`);
} else if (cmd === 'build') {
  mkdirSync(cfg.runsDir, { recursive: true });
  const lock = join(cfg.runsDir, 'snapshot-build.lock');
  try {
    if (Date.now() - statSync(lock).mtimeMs < 30 * 60_000) { out('remote:snapshot: another build is running (lock file is fresh); not starting a second one.'); process.exit(0); }
  } catch {}
  closeSync(openSync(lock, 'w'));
  const run = { id: newRunId(), ticket: 'none', agent: whoAmI().agent, purpose: 'snapshot' };
  run.dir = makeRunDir(cfg, run.id);
  const fleet = new Fleet({ client, cfg, run, log: out });
  const repo = repoInfo(root);
  const t0 = Date.now();
  const start = new Date().toISOString();
  let res = null;
  let error = null;
  try {
    res = await buildSnapshot({ fleet, cfg, root, log: out });
    out(res.reused ? `remote:snapshot: ${res.name} already exists` : `remote:snapshot: built ${res.name} in ${(res.buildMs / 1000).toFixed(0)}s`);
    if (!res.reused) await pruneSnapshots(client, cfg);
  } catch (e) {
    error = scrubKeyShapes(e.message);
    out(`remote:snapshot: FAILED: ${error}`);
  } finally {
    const td = await fleet.teardown(error ? 'error' : 'done');
    const boxes = fleet.ledgerBoxes();
    if (boxes.length) {
      appendLedger(cfg.ledgerPath, {
        type: 'run', runId: run.id, who: whoAmI(), ticket: null, repo: repo.repo, branch: 'origin/main', commit: res?.commit ?? repo.originMain, purpose: 'snapshot', mode: 'snapshot build',
        start, end: new Date().toISOString(), wallSeconds: Math.round((Date.now() - t0) / 100) / 10, setupSeconds: Math.round((Date.now() - t0) / 100) / 10, computeSeconds: 0,
        snapshot: res ? { name: res.name, installMs: res.installMs, bytes: res.bytes } : null, boxes, cost: estimateCost(cfg, boxes), result: error ? 'error' : 'pass', error, teardown: td, runDir: run.dir,
      }, client.secrets);
    }
    rmSync(lock, { force: true });
  }
  process.exitCode = error ? 1 : 0;
} else {
  out('usage: pnpm remote:snapshot build|list|prune [--yes] [--root <repo>] [--quiet]');
  process.exitCode = 2;
}
export { chooseSnapshot };
