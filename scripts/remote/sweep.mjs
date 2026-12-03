#!/usr/bin/env node
// IDX-868: `pnpm remote:sweep` lists every Daytona box labelled project=idx and marks the ones to delete: past their `ttl` label,
// without a `ttl` label, or belonging to a run started on this machine whose process is gone. Dry run by default; `--yes` deletes,
// by EXACT id only (never a name pattern). `--id <id>` / `--run <runId>` narrow it. A box whose size the API leaves empty is priced
// at the per-box maximum and flagged: a list API can show 0 resources for a running box, so a zero is never trusted.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadConfig } from './config.mjs';
import { NoKeyError } from './credentials.mjs';
import { chooseProvider, openProvider } from './provider.mjs';
import { appendLedger } from './ledger.mjs';
import { boxHourlyUsd, scrubKeyShapes } from './lib.mjs';

const out = (s) => process.stdout.write(`${scrubKeyShapes(s)}\n`);

/** Pure: why a box should go, or null. `liveRun(runId)` says true/false/null (null = run not from this machine). */
export function sweepReason(box, { now = Date.now(), liveRun = () => null } = {}) {
  const l = box.labels ?? {};
  const state = String(box.state);
  if (['destroyed', 'destroying'].includes(state)) return null;
  const ttl = Date.parse(l.ttl ?? '');
  if (Number.isNaN(ttl)) return 'no ttl label';
  if (ttl < now) return `past its ttl (${l.ttl})`;
  const live = l.run ? liveRun(l.run) : null;
  if (live === false && Date.parse(box.createdAt ?? '') < now - 120_000) return `its run ${l.run} is no longer running on this machine`;
  return null;
}

export function liveRunChecker(runsDir) {
  return (runId) => {
    const base = runId.replace(/-s$/, '');
    const dir = join(runsDir, base);
    if (!existsSync(dir)) return null; // not started here
    for (const d of [join(runsDir, runId), dir]) {
      const f = join(d, 'live.json');
      if (!existsSync(f)) continue;
      try { process.kill(JSON.parse(readFileSync(f, 'utf8')).pid, 0); return true; } catch { /* pid gone */ }
    }
    return false;
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const yes = argv.includes('--yes');
  const onlyId = argv.includes('--id') ? argv[argv.indexOf('--id') + 1] : null;
  const onlyRun = argv.includes('--run') ? argv[argv.indexOf('--run') + 1] : null;
  const cfg = loadConfig();
  const provider = chooseProvider(argv.includes('--provider') ? argv[argv.indexOf('--provider') + 1] : null, cfg);
  let prov;
  try { prov = openProvider(cfg, provider); } catch (e) { if (e instanceof NoKeyError) { out(e.message); process.exit(3); } throw e; }
  const client = prov.client;
  // OVH: only instances named idx--... are listed at all (the project may hold other work). Price: live catalog, else the worst case.
  const ovhPrice = provider === 'ovh' ? await client.price() : null;
  const ovhRate = provider === 'ovh' ? (ovhPrice.known ? ovhPrice.hourlyUsd : cfg.ovh.worstCaseHourlyUsd) : null;
  const boxes = await client.listSandboxes(provider === 'ovh' ? undefined : { project: 'idx' });
  const live = liveRunChecker(cfg.runsDir);
  let burn = 0;
  let unknownSize = 0;
  const doomed = [];
  for (const b of boxes) {
    if (onlyId && b.id !== onlyId) continue;
    if (onlyRun && !(b.labels?.run ?? '').startsWith(onlyRun)) continue;
    const sizeKnown = Number(b.cpu) > 0 && Number(b.memory) > 0;
    if (!sizeKnown) unknownSize++;
    const rate = ovhRate ?? boxHourlyUsd(cfg, sizeKnown ? { cpu: b.cpu, memoryGiB: b.memory, diskGiB: b.disk } : {});
    if (String(b.state) === 'started') burn += rate;
    const why = onlyId ? 'named with --id' : sweepReason(b, { liveRun: live });
    out(`${why ? 'DELETE' : 'keep  '}  ${b.id}  ${String(b.state).padEnd(9)} ${b.labels?.purpose ?? '?'}/${b.labels?.role ?? '?'}  run=${b.labels?.run ?? '?'}  ticket=${b.labels?.ticket ?? '?'}  agent=${b.labels?.agent ?? '?'}  ttl=${b.labels?.ttl ?? 'none'}  $${rate.toFixed(3)}/h${sizeKnown ? '' : ' (size not reported: priced at the maximum, unverified)'}${why ? `  <- ${why}` : ''}`);
    if (why) doomed.push({ id: b.id, why });
  }
  out(`\n${boxes.length} project=idx box(es); ${doomed.length} to delete; running now about $${burn.toFixed(3)}/h${unknownSize ? ` (${unknownSize} with no size reported, priced at the maximum)` : ''}`);
  if (!doomed.length) return;
  if (!yes) { out('Dry run. Add --yes to delete exactly the ids marked DELETE.'); return; }
  const results = [];
  for (const d of doomed) {
    let status = 'FAILED';
    for (let i = 0; i < 3 && status === 'FAILED'; i++) {
      try { status = await client.deleteSandbox(d.id); } catch (e) { out(`  delete ${d.id} failed: ${e.message}`); await new Promise((r) => setTimeout(r, 2000)); }
    }
    results.push({ ...d, status });
    out(`  ${status === 'FAILED' ? 'FAILED ' : 'deleted'} ${d.id}`);
  }
  appendLedger(cfg.ledgerPath, { type: 'sweep', provider, deleted: results.filter((r) => r.status !== 'FAILED').map((r) => r.id), failed: results.filter((r) => r.status === 'FAILED').map((r) => r.id), reasons: results.map((r) => r.why) }, client.secrets);
  if (results.some((r) => r.status === 'FAILED')) process.exitCode = 1;
}

if (process.argv[1]?.endsWith('sweep.mjs')) main().catch((e) => { out(`remote:sweep: ${e.message}`); process.exit(2); });
