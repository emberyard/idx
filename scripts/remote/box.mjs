#!/usr/bin/env node
// IDX-868: `pnpm remote:box` an on-demand throwaway box for experiments and heavy captures: create, (optionally) put this worktree in it,
// run your commands, copy files out, delete. Same labels, guards, TTL, ledger and teardown as check:remote.
//   pnpm remote:box --cmd "uname -a"
//   pnpm remote:box --with-code --cmd "pnpm --dir apps/host exec vitest run test/x.test.ts" --get /work/idx/apps/host/coverage
//   options: --with-code (warm base + this worktree in /work/idx)  --purpose capture|experiment  --minutes <expected>
//            --get <remote path> (file or folder, repeatable; lands in the run folder or --out <dir>)  --set key=value
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { Fleet, makeRunDir } from './boxes.mjs';
import { loadConfig } from './config.mjs';
import { NoKeyError } from './credentials.mjs';
import { chooseProvider, openProvider } from './provider.mjs';
import { appendLedger, readLedger } from './ledger.mjs';
import { budgetCheck, estimateCost, expectedSeconds, limitsFor, newRunId, projectedHourlyUsd, scrubKeyShapes, spentToday, ticketFromBranch, ttlMinutesFor, usageRow, whoAmI } from './lib.mjs';
import { buildPatch, buildUpload, repoInfo, stageTree } from './payload.mjs';
import { chooseSnapshot, worktreeLockHash } from './snapshot.mjs';
import { prepareSnapshot, prepareUpload } from './transport.mjs';

const out = (s) => process.stdout.write(`${scrubKeyShapes(s)}\n`);

export function parseBoxArgs(argv) {
  const a = { provider: null, cmds: [], gets: [], withCode: false, purpose: 'experiment', minutes: null, out: null, sets: [], override: false };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const v = () => { const x = argv[++i]; if (x === undefined) throw new Error(`${k} needs a value`); return x; };
    if (k === '--cmd') a.cmds.push(v());
    else if (k === '--provider') a.provider = v();
    else if (k === '--get') a.gets.push(v());
    else if (k === '--with-code') a.withCode = true;
    else if (k === '--purpose') a.purpose = v();
    else if (k === '--minutes') a.minutes = Number(v());
    else if (k === '--out') a.out = v();
    else if (k === '--set') a.sets.push(v());
    else if (k === '--override-daily-cap' || k === '--override-run-cap') a.override = true;
    else throw new Error(`unknown option ${k}`);
  }
  if (!['capture', 'experiment', 'box'].includes(a.purpose)) throw new Error('--purpose must be capture, experiment or box');
  if (!a.cmds.length) throw new Error('give at least one --cmd "<shell command>"');
  return a;
}

async function main() {
  const args = parseBoxArgs(process.argv.slice(2));
  const root = process.cwd();
  const cfg = loadConfig({ sets: args.sets });
  const provider = chooseProvider(args.provider, cfg);
  const lim = limitsFor(cfg, provider);
  try { cfg.pnpmVersion = /pnpm@([\d.]+)/.exec(JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')).packageManager ?? '')?.[1] ?? null; } catch {}
  const repo = repoInfo(root);
  const ticket = ticketFromBranch(repo.branch);
  const history = readLedger(cfg.ledgerPath);
  const expected = args.minutes ? { seconds: args.minutes * 60, from: '--minutes' } : expectedSeconds(cfg, args.purpose, history, provider);
  const ttl = ttlMinutesFor(cfg, expected.seconds);
  let projected = ((expected.seconds + 60) / 3600) * projectedHourlyUsd(cfg, provider);
  const run = { id: newRunId(), ticket, agent: whoAmI().agent, purpose: args.purpose };
  out(`remote:box  run=${run.id}  ticket=${ticket ?? '(none)'}  expected ${Math.round(expected.seconds)}s (${expected.from})  ttl ${ttl} min  est $${projected.toFixed(3)}`);
  if (!ticket) out('remote:box  WARNING: no ticket key in the branch name; logged with ticket=none.');
  let prov;
  try { prov = openProvider(cfg, provider, { log: out }); } catch (e) { if (e instanceof NoKeyError) { out(e.message); process.exit(3); } throw e; }
  if (provider === 'ovh') {
    const price = await prov.client.price();
    if (price.known) { projected = ((expected.seconds + 60) / 3600) * price.hourlyUsd; out(`remote:box  OVH price $${price.hourlyUsd.toFixed(4)}/h (${price.source}); est $${projected.toFixed(3)}`); }
    else out(`remote:box  OVH price UNKNOWN (${price.reason}); worst case used, not zero`);
  }
  const budget = budgetCheck(lim, { spent: spentToday(history, new Date(), provider), projected, override: args.override });
  if (budget.message) out(`remote:box  ${budget.message}`);
  if (!budget.ok) process.exit(4);
  run.dir = makeRunDir(cfg, run.id);
  const client = prov.client;
  const fleet = new Fleet({ client, cfg, run, log: out });
  const t0 = Date.now();
  const start = new Date().toISOString();
  const steps = [];
  let result = 'error';
  let error = null;
  let setupMs = 0;
  let transport = null;
  let tree = null;
  // Ctrl-C / SIGTERM: delete the box, then still write the run line (cost included).
  fleet.abortHook = async (sig) => {
    const td = await fleet.teardown(`signal ${sig}`);
    const boxes = fleet.ledgerBoxes();
    try {
      appendLedger(cfg.ledgerPath, { type: 'run', provider, runId: run.id, who: whoAmI(), ticket: ticket ?? null, repo: repo.repo, branch: repo.branch, commit: repo.commit, tree, purpose: args.purpose, mode: 'box', start, end: new Date().toISOString(), wallSeconds: Math.round((Date.now() - t0) / 100) / 10, steps, boxes, cost: estimateCost(cfg, boxes), usage: usageRow({ provider, boxes, purpose: args.purpose, ticket: ticket ?? null, agent: whoAmI().agent, setupSeconds: undefined, computeSeconds: undefined, cost: estimateCost(cfg, boxes), result: `aborted-${sig}`, exitCode: 130, teardown: td, start }), result: `aborted-${sig}`, teardown: td, runDir: run.dir }, client.secrets);
    } catch {}
  };
  const watchdog = setTimeout(() => { out(`remote:box  WATCHDOG: past the ${ttl} min TTL; tearing down.`); fleet.teardown('watchdog').finally(() => process.exit(124)); }, ttl * 60_000);
  try {
    let snap = null;
    let payload = null;
    if (args.withCode) {
      const snaps = cfg.transport === 'snapshot' ? await client.listSnapshots(cfg.snapshotPrefix) : [];
      const sel = chooseSnapshot(cfg, snaps, { originMain12: repo.originMain.slice(0, 12), lock: worktreeLockHash(root, (p) => readFileSync(p)) });
      const commit = sel.snap ? repoCommit(root, sel.snap.meta.commit12) : null;
      if (sel.snap && commit) { snap = sel.snap.name; payload = buildPatch(root, cfg, client.secrets, stageTree(root, cfg, commit).tree); transport = 'snapshot'; }
      else { payload = buildUpload(root, cfg, client.secrets); transport = 'upload'; }
      tree = payload.tree;
    }
    const rec = await fleet.create({ role: 'box', purpose: args.purpose, snapshot: snap ?? undefined, ttlMinutes: ttl });
    if (payload) await (transport === 'snapshot' ? prepareSnapshot(fleet, rec, payload) : prepareUpload(fleet, rec, payload));
    setupMs = Date.now() - t0;
    out(`remote:box  box ready in ${(setupMs / 1000).toFixed(1)}s${transport ? ` (${transport}, tree ${tree.slice(0, 12)})` : ''}`);
    let allOk = true;
    for (const [i, c] of args.cmds.entries()) {
      const r = await fleet.step(rec, `cmd${i + 1}`, c, { timeoutSec: Math.max(60, ttl * 60 - 60), cwd: args.withCode ? '/work/idx' : '/work' });
      steps.push({ name: c.slice(0, 120), ok: r.ok, seconds: Math.round(r.ms / 100) / 10 });
      out(`${r.ok ? 'PASS' : 'FAIL'}  ${(r.ms / 1000).toFixed(1).padStart(6)}s  ${c}`);
      out(r.tail.split('\n').slice(-15).map((l) => `      ${l}`).join('\n'));
      allOk &&= r.ok;
    }
    const dest = args.out ?? join(run.dir, 'files');
    for (const g of args.gets) {
      const x = await fleet.exec(rec, `p=${JSON.stringify(g)}; if [ -d "$p" ]; then tar -czf /work/get.tgz -C "$p" .; else tar -czf /work/get.tgz -C "$(dirname "$p")" "$(basename "$p")"; fi && echo ok`, 300);
      if (x.code !== 0) { out(`remote:box  could not pack ${g}: ${x.out.slice(-200)}`); allOk = false; continue; }
      const buf = await client.download(rec.sb, '/work/get.tgz');
      mkdirSync(dest, { recursive: true });
      const file = join(dest, `${basename(g) || 'root'}.tgz`);
      writeFileSync(file, buf);
      out(`remote:box  copied ${g} -> ${file} (${(buf.length / 1024).toFixed(1)} KB; tar -xzf to unpack)`);
    }
    result = allOk ? 'pass' : 'fail';
  } catch (e) {
    error = scrubKeyShapes(e.message);
    out(`remote:box  ERROR: ${error}`);
  } finally {
    clearTimeout(watchdog);
    const td = await fleet.teardown(result);
    const boxes = fleet.ledgerBoxes();
    const cost = estimateCost(cfg, boxes);
    const wall = (Date.now() - t0) / 1000;
    out(`remote:box  ${result.toUpperCase()}  wall ${wall.toFixed(1)}s (setup ${(setupMs / 1000).toFixed(1)}s)  est $${cost.usd.toFixed(4)}  teardown ${td.failed.length ? 'FAILED' : 'ok'}  logs ${run.dir}`);
    appendLedger(cfg.ledgerPath, {
      type: 'run', provider, usage: usageRow({ provider, boxes, purpose: args.purpose, ticket: ticket ?? null, agent: whoAmI().agent, setupSeconds: Math.round(setupMs / 100) / 10, computeSeconds: Math.round((wall - setupMs / 1000) * 10) / 10, cost, result, exitCode: result === 'pass' ? 0 : 1, teardown: td, start }), runId: run.id, who: whoAmI(), ticket: ticket ?? null, repo: repo.repo, branch: repo.branch, commit: repo.commit, tree, transport, purpose: args.purpose, mode: 'box',
      start, end: new Date().toISOString(), wallSeconds: Math.round(wall * 10) / 10, setupSeconds: Math.round(setupMs / 100) / 10, computeSeconds: Math.round((wall - setupMs / 1000) * 10) / 10,
      steps, boxes, cost, result, error, teardown: td, estimate: { seconds: Math.round(expected.seconds), from: expected.from, usd: Math.round(projected * 10000) / 10000, ttlMinutes: ttl },
      actualVsEstimate: { seconds: Math.round(wall), estimateSeconds: Math.round(expected.seconds), ratio: Math.round((wall / expected.seconds) * 100) / 100 }, runDir: run.dir,
    }, client.secrets);
    process.exitCode = result === 'pass' ? 0 : 1;
  }
}

function repoCommit(root, short) {
  try { return execFileSync('git', ['-C', root, 'rev-parse', '--verify', '--quiet', `${short}^{commit}`], { encoding: 'utf8' }).trim() || null; } catch { return null; }
}

if (process.argv[1]?.endsWith('box.mjs')) main().catch((e) => { out(`remote:box: ${e.message}`); process.exit(2); });
