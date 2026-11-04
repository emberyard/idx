#!/usr/bin/env node
// IDX-868: `pnpm remote:report [--out <file.html>] [--review]` turns the run ledger into one offline HTML report: time, cost and counts
// per ticket, agent, purpose and day; setup versus compute; estimate versus actual; failures and teardown problems; wall-clock saved
// against GitHub's pre-merge check. With `reportKitDir` set (a report kit folder with build.mjs) it builds through that kit, with the
// ownership sidecar and its self-review (`--review`); otherwise it uses the repo's own scripts/report-kit (spec JSON, no network).
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadConfig } from './config.mjs';
import { readLedger } from './ledger.mjs';
import { median, whoAmI } from './lib.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const r2 = (x) => Math.round(x * 100) / 100;
const r4 = (x) => Math.round(x * 10000) / 10000;

/** Pure: everything the report shows, computed from ledger entries. */
export function aggregate(entries, cfg, now = new Date()) {
  // `correction` lines amend an earlier run line by id (the ledger is append-only); e.g. a queue wait recorded before the field existed.
  const fixes = new Map(entries.filter((e) => e.type === 'correction').map((e) => [e.runId, e.set ?? {}]));
  const runs = entries.filter((e) => e.type === 'run').map((r) => ({ ...r, ...(fixes.get(r.runId) ?? {}) })).map((r) => ({
    ...r,
    // Time the checks themselves took: wall minus waiting in the queue and minus building a warm image first.
    runSeconds: r.wallSeconds == null ? null : Math.max(0, r.wallSeconds - (r.queuedSeconds ?? 0) - ((r.snapshot?.builtNow ? r.snapshot.buildMs : 0) ?? 0) / 1000),
  }));
  const group = (keyFn) => {
    const m = new Map();
    for (const r of runs) {
      const k = keyFn(r) ?? 'none';
      const g = m.get(k) ?? { key: k, runs: 0, usd: 0, wall: 0, setup: 0, compute: 0, pass: 0, fail: 0, error: 0, boxes: 0, unverified: 0 };
      g.runs++; g.usd += r.cost?.usd ?? 0; g.wall += r.wallSeconds ?? 0; g.setup += r.setupSeconds ?? 0; g.compute += r.computeSeconds ?? 0; g.boxes += r.boxes?.length ?? 0;
      if (r.result === 'pass') g.pass++; else if (r.result === 'fail') g.fail++; else g.error++;
      if (r.cost?.unverified) g.unverified++;
      m.set(k, g);
    }
    return [...m.values()].map((g) => ({ ...g, usd: r4(g.usd), wall: r2(g.wall), setup: r2(g.setup), compute: r2(g.compute) })).sort((a, b) => b.usd - a.usd);
  };
  const gates = runs.filter((r) => r.purpose === 'gate' && r.result === 'pass');
  const gh = cfg.baselines.githubGateSeconds;
  const byTransport = {};
  for (const r of runs.filter((x) => x.purpose === 'gate' && x.result !== 'error' && x.setup)) {
    const t = r.transport === 'upload' && r.fanout ? 'upload-fanout' : r.transport ?? 'unknown';
    const setups = Object.values(r.setup).map((s) => (s.setupMs ?? 0) / 1000).filter((x) => x > 0);
    (byTransport[t] ??= []).push({ runId: r.runId, wall: r.runSeconds, setup: Math.max(0, ...setups), bytes: r.payload?.bytes ?? null });
  }
  const problems = runs.filter((r) => (r.teardown?.failed?.length ?? 0) > 0 || r.teardown?.leftover === 'unknown' || (Array.isArray(r.teardown?.leftover) && r.teardown.leftover.length) || r.cost?.unverified);
  const failures = runs.filter((r) => r.result !== 'pass' && r.result !== 'not-configured').map((r) => ({
    runId: r.runId, start: r.start, purpose: r.purpose, ticket: r.ticket ?? 'none', agent: r.who?.agent ?? '?', result: r.result,
    what: r.error ? String(r.error).slice(0, 160) : summarizeSteps((r.steps ?? []).filter((s) => s.ok === false).map((s) => s.name)) || r.result,
  }));
  const est = runs.filter((r) => r.actualVsEstimate).map((r) => ({ runId: r.runId, purpose: r.purpose, estimate: r.actualVsEstimate.estimateSeconds, actual: r.actualVsEstimate.seconds, ratio: r.actualVsEstimate.ratio }));
  const totals = {
    runs: runs.length, usd: r4(runs.reduce((s, r) => s + (r.cost?.usd ?? 0), 0)), boxSeconds: runs.reduce((s, r) => s + (r.cost?.boxSeconds ?? 0), 0),
    boxes: runs.reduce((s, r) => s + (r.boxes?.length ?? 0), 0), pass: runs.filter((r) => r.result === 'pass').length,
    fail: runs.filter((r) => r.result === 'fail').length, error: runs.filter((r) => !['pass', 'fail'].includes(r.result)).length,
    setup: r2(runs.reduce((s, r) => s + (r.setupSeconds ?? 0), 0)), compute: r2(runs.reduce((s, r) => s + (r.computeSeconds ?? 0), 0)),
    unverified: runs.filter((r) => r.cost?.unverified).length, teardownProblems: problems.length,
    deletesFailed: runs.reduce((s, r) => s + (r.teardown?.failed?.length ?? 0), 0),
  };
  const gateMedian = median(gates.map((g) => g.runSeconds));
  return {
    builtAt: now.toISOString(), ledgerLines: entries.length, ratesCheckedAt: cfg.ratesCheckedAt, ratesSource: cfg.ratesSource,
    first: runs[0]?.start ?? null, last: runs.at(-1)?.end ?? null,
    totals, byTicket: group((r) => r.ticket), byAgent: group((r) => r.who?.agent), byPurpose: group((r) => r.purpose), byDay: group((r) => String(r.start ?? '').slice(0, 10)).sort((a, b) => a.key.localeCompare(b.key)),
    gate: {
      passed: gates.length, medianWall: gateMedian, githubSeconds: gh, localSeconds: cfg.baselines.localGateSeconds, localNote: cfg.baselines.localGateNote,
      githubMeasuredAt: cfg.baselines.githubMeasuredAt ?? null,
      savedPerRun: gateMedian != null ? r2(gh - gateMedian) : null, savedTotalMin: r2(gates.reduce((s, g) => s + Math.max(0, gh - g.runSeconds), 0) / 60),
      medianSetup: median(gates.map((g) => g.setupSeconds)), medianCompute: median(gates.map((g) => g.computeSeconds)), medianUsd: median(gates.map((g) => g.cost?.usd ?? 0)),
      runs: gates.map((g) => ({ runId: g.runId, wall: g.runSeconds, queued: g.queuedSeconds ?? 0, setup: g.setupSeconds, compute: g.computeSeconds, usd: g.cost?.usd ?? 0, transport: g.transport, start: g.start })),
    },
    byTransport,
    measurements: runs.filter((r) => r.measurement).map((r) => ({ runId: r.runId, ...r.measurement })),
    failures, problems: problems.map((r) => ({ runId: r.runId, start: r.start, failed: r.teardown?.failed ?? [], leftover: r.teardown?.leftover, unverified: !!r.cost?.unverified })),
    estimates: est,
    corrections: [...fixes.entries()].map(([runId, set]) => ({ runId, set })),
    notices: entries.filter((e) => e.type === 'notice').map((e) => ({ at: e.at, level: e.level, message: e.message })),
    sweeps: entries.filter((e) => e.type === 'sweep').map((e) => ({ at: e.at, deleted: e.deleted?.length ?? 0, failed: e.failed?.length ?? 0 })),
    runsTable: runs.map((r) => ({ runId: r.runId, start: r.start, purpose: r.purpose, mode: r.mode, ticket: r.ticket ?? 'none', agent: r.who?.agent ?? '?', transport: r.transport ?? '-', result: r.result, wall: r.wallSeconds ?? 0, setup: r.setupSeconds ?? 0, compute: r.computeSeconds ?? 0, boxes: r.boxes?.length ?? 0, usd: r.cost?.usd ?? 0, unverified: !!r.cost?.unverified, teardown: (r.teardown?.failed?.length ? 'FAILED' : 'ok') })),
  };
}

function summarizeSteps(names) {
  return names.length > 3 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ');
}

/** Spec for the repo's own report kit (used when no external kit is configured). */
export function repoKitSpec(A) {
  const usd = (x) => `$${Number(x).toFixed(3)}`;
  return {
    title: 'Remote check runs',
    subtitle: `${A.totals.runs} runs from the run log, built ${A.builtAt.slice(0, 16).replace('T', ' ')} UTC`,
    generated: `Built from the run log (${A.ledgerLines} lines). Costs are estimates from list prices checked ${A.ratesCheckedAt}.`,
    generatedAt: A.builtAt,
    tldr: [
      A.gate.medianWall != null ? `A full pre-merge check took a median ${Math.round(A.gate.medianWall)} s on cloud machines against ${A.gate.githubSeconds} s on GitHub.` : 'No full pre-merge check has passed yet.',
      `${A.totals.runs} runs cost about ${usd(A.totals.usd)} in total (estimate).`,
      A.totals.teardownProblems ? `${A.totals.teardownProblems} run(s) had a machine-removal problem; see the table.` : 'Every machine was removed after its run.',
    ],
    kpis: [
      { label: 'Runs', value: String(A.totals.runs) },
      { label: 'Estimated cost', value: usd(A.totals.usd) },
      { label: 'Median full check', value: A.gate.medianWall != null ? `${Math.round(A.gate.medianWall)} s` : 'n/a' },
      { label: 'Removal problems', value: String(A.totals.teardownProblems), good: A.totals.teardownProblems === 0 },
    ],
    sections: [
      { title: 'Cost by task', blocks: [{ type: 'chart', kind: 'bar', title: 'Estimated dollars per task', unit: '$', source: 'Run log', confidence: 'medium', points: A.byTicket.slice(0, 20).map((g) => ({ label: g.key, value: g.usd })) }] },
      { title: 'All runs', blocks: [{ type: 'table', title: 'Runs', source: 'Run log', confidence: 'high', columns: [{ key: 'start', label: 'Start' }, { key: 'purpose', label: 'Purpose' }, { key: 'ticket', label: 'Task' }, { key: 'agent', label: 'Who' }, { key: 'result', label: 'Result' }, { key: 'wall', label: 'Seconds', type: 'number' }, { key: 'usd', label: 'Dollars', type: 'number' }], rows: A.runsTable.map((r) => ({ ...r, start: r.start?.slice(0, 16) ?? '' })) }] },
      { title: 'Sources', blocks: [{ type: 'text', body: 'The run log written by check:remote, remote:box and remote:snapshot.' }] },
      { title: 'Unknowns', blocks: [{ type: 'text', body: 'Real billed spend is shown only in the provider dashboard; these are list-price estimates.' }] },
    ],
  };
}

async function main() {
  const argv = process.argv.slice(2);
  const cfg = loadConfig();
  const A = aggregate(readLedger(cfg.ledgerPath), cfg);
  const outFile = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : join(dirname(cfg.ledgerPath), 'report', 'REMOTE-RUNS.html');
  const dir = dirname(outFile);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'remote-runs-data.json'), `${JSON.stringify(A, null, 1)}\n`);
  const kit = cfg.reportKitDir;
  if (kit && existsSync(join(kit, 'build.mjs'))) {
    // Shared kit: copy the editable source + page script next to the output, write the ownership sidecar, build (and self-review).
    const src = join(dir, 'remote-runs.src.html');
    copyFileSync(join(HERE, 'report', 'remote-runs.src.html'), src);
    copyFileSync(join(HERE, 'report', 'remote-runs.js'), join(dir, 'remote-runs.js'));
    const owner = {
      madeBy: process.env.REPORT_MADE_BY || `remote:report (${whoAmI().agent})`, project: 'IDX', reader: 'Rahul',
      for: 'Shows what the cloud test machines did: time, cost, who ran them, for which task, and whether every machine was removed.',
      answers: 'Are the cloud checks faster than GitHub, what do they cost, and is anything left running or failing?',
      partOf: 'Faster pre-merge checks on cloud machines', ticket: 'IDX-868',
    };
    writeFileSync(join(dir, 'remote-runs.owner.json'), `${JSON.stringify(owner, null, 1)}\n`);
    const args = [join(kit, 'build.mjs'), src, outFile, ...(argv.includes('--review') ? ['--review'] : [])];
    process.stdout.write(execFileSync(process.execPath, args, { encoding: 'utf8', timeout: 600_000 }));
  } else {
    const { buildReport } = await import('../report-kit/build.mjs');
    writeFileSync(outFile, buildReport(repoKitSpec(A)));
    console.log('remote:report  built with the repo report kit (set reportKitDir to use a shared kit)');
  }
  console.log(`remote:report  ${A.totals.runs} runs  ->  ${outFile}`);
}

if (process.argv[1]?.endsWith('report.mjs')) main().catch((e) => { console.error(`remote:report: ${e.message}`); process.exit(2); });
