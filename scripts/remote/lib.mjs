// IDX-868: pure helpers for remote runs (no I/O), so node:test can cover them with fixtures: run ids, labels, who ran it,
// cost estimates, expected duration and TTL from the ledger history, budget and capacity guards, the gate plan and the summary lines.
import { ticketFromBranch } from '../dev/check-pr-lib.mjs';

export { ticketFromBranch };

export const PURPOSES = ['gate', 'only', 'box', 'capture', 'experiment', 'snapshot'];

/** Short sortable id: 20261104-1632-ab12. */
export function newRunId(now = new Date(), rand = Math.random) {
  const p = (n) => String(n).padStart(2, '0');
  const ist = new Date(now.getTime());
  const stamp = `${ist.getUTCFullYear()}${p(ist.getUTCMonth() + 1)}${p(ist.getUTCDate())}-${p(ist.getUTCHours())}${p(ist.getUTCMinutes())}`;
  return `${stamp}-${Math.floor(rand() * 0xffff).toString(16).padStart(4, '0')}`;
}

/** Who started the run: an explicit agent name, else the CLI session, else the OS user. */
export function whoAmI(env = process.env) {
  if (env.IDX_AGENT_NAME) return { agent: env.IDX_AGENT_NAME, kind: 'agent' };
  if (env.CLAUDE_CODE_SESSION_ID) return { agent: `claude-${env.CLAUDE_CODE_SESSION_ID.slice(0, 8)}`, kind: 'session' };
  return { agent: env.USER || env.USERNAME || 'unknown', kind: 'user' };
}

/** Daytona label values: keep them short and plain. */
const labelValue = (v) => String(v ?? 'none').replace(/[^A-Za-z0-9._:+-]/g, '-').slice(0, 63) || 'none';

export function labelsFor({ run, role, purpose, ttlMinutes, now = new Date() }) {
  return {
    project: 'idx',
    ticket: labelValue(run.ticket ?? 'none'),
    agent: labelValue(run.agent),
    purpose: labelValue(purpose ?? run.purpose),
    run: labelValue(run.id),
    role: labelValue(role),
    ttl: new Date(now.getTime() + ttlMinutes * 60_000).toISOString().replace(/\.\d+Z$/, 'Z'),
  };
}

/** Hourly price of one box from the config rates. A box with unknown size is priced at the per-sandbox maximum (never 0). */
export function boxHourlyUsd(cfg, box = {}) {
  const r = cfg.rates;
  const cpu = Number(box.cpu) > 0 ? Number(box.cpu) : 4;
  const mem = Number(box.memoryGiB) > 0 ? Number(box.memoryGiB) : 8;
  const disk = Number(box.diskGiB) > 0 ? Number(box.diskGiB) : 10;
  return cpu * r.vcpuHour + mem * r.memGiBHour + Math.max(0, disk - r.freeDiskGiB) * r.diskGiBHour;
}

/**
 * Estimated cost of a set of boxes: hourly price x seconds alive (start -> end). A box with no end (delete failed or not
 * recorded) is charged until `now` and the result is marked unverified; nothing is ever assumed free.
 */
export function estimateCost(cfg, boxes, now = Date.now()) {
  let usd = 0;
  let unverified = false;
  let boxSeconds = 0;
  for (const b of boxes) {
    const start = Date.parse(b.start);
    let end = Date.parse(b.end ?? '');
    if (Number.isNaN(start)) { unverified = true; continue; }
    if (Number.isNaN(end) || b.deleteStatus === 'FAILED') { end = now; unverified = true; }
    const secs = Math.max(0, (end - start) / 1000);
    boxSeconds += secs;
    usd += (secs / 3600) * (b.hourlyUsd ?? boxHourlyUsd(cfg, b));
  }
  return { usd: Math.round(usd * 10000) / 10000, boxSeconds: Math.round(boxSeconds), unverified, label: 'estimate from list prices', ratesCheckedAt: cfg.ratesCheckedAt };
}

export function median(xs) {
  const s = xs.filter((x) => Number.isFinite(x)).sort((a, b) => a - b);
  if (!s.length) return null;
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
}

/** Expected wall seconds for a purpose: median of the last N successful runs of it, else the measured default. */
export function expectedSeconds(cfg, purpose, history = [], provider = 'daytona') {
  const table = provider === 'ovh' ? cfg.ovh.expectedSeconds : cfg.expectedSeconds;
  const recent = history.filter((e) => e.type === 'run' && (e.provider ?? 'daytona') === provider && e.purpose === purpose && e.result === 'pass' && Number.isFinite(e.wallSeconds)).slice(-cfg.medianWindow);
  const m = median(recent.map((e) => e.wallSeconds));
  return { seconds: m ?? table[purpose] ?? table.experiment, from: m ? `median of last ${recent.length}` : 'measured default' };
}

/** Hard TTL in whole minutes: expected x factor, never below the floor. */
export function ttlMinutesFor(cfg, expectedSecs) {
  return Math.max(cfg.ttlMinMinutes, Math.ceil((expectedSecs * cfg.ttlFactor) / 60));
}

const dayOf = (iso) => String(iso ?? '').slice(0, 10);

/** Spend so far today (UTC day) from the ledger run lines. */
export function spentToday(history, now = new Date(), provider = 'daytona') {
  const today = now.toISOString().slice(0, 10);
  return history.filter((e) => e.type === 'run' && dayOf(e.start) === today && (e.provider ?? 'daytona') === provider).reduce((s, e) => s + (e.cost?.usd ?? 0), 0);
}

/**
 * Budget decision before a run starts. `projected` = what this run is expected to cost.
 * hard stop (needs override) > per-run cap (needs override) > soft notice > ok.
 */
export function budgetCheck(cfg, { spent, projected, override = false }) {
  const after = spent + projected;
  if (projected > cfg.runCostCapUsd && !override) return { ok: false, level: 'run-cap', message: `This run is expected to cost about $${projected.toFixed(3)}, above the per-run cap of $${cfg.runCostCapUsd}. Re-run with --override-run-cap if you mean it.` };
  if (after > cfg.dailyHardUsd && !override) return { ok: false, level: 'daily-hard', message: `Today's remote spend would reach about $${after.toFixed(2)}, past the hard stop of $${cfg.dailyHardUsd}/day. Rahul must approve; then re-run with --override-daily-cap.` };
  if (after > cfg.dailySoftUsd) return { ok: true, level: 'daily-soft', message: `Notice: today's remote spend is about $${after.toFixed(2)}, above the soft line of $${cfg.dailySoftUsd}/day.` };
  return { ok: true, level: 'ok', message: '' };
}

/**
 * How many boxes may start now. Uses our own limit and the live org quota for the region (in-use vCPU from the API).
 * When the API gives no usage numbers, assume the worst (no room beyond our own running boxes) and say so.
 */
export function capacity(cfg, { usage, region, ourRunning = 0, need }) {
  const row = (usage?.regionUsage ?? []).find((r) => r.regionId === region && r.sandboxClass === 'container');
  const perBox = cfg.box.cpu;
  const ownRoom = cfg.maxConcurrentBoxes - ourRunning;
  if (!row || !Number.isFinite(row.totalCpuQuota) || !Number.isFinite(row.currentCpuUsage)) {
    return { canStart: Math.max(0, Math.min(need, ownRoom)), quotaKnown: false, note: 'org quota unreadable; using only our own box limit' };
  }
  const free = row.totalCpuQuota - row.currentCpuUsage - cfg.quotaHeadroomVcpu;
  const quotaRoom = Math.floor(free / perBox);
  const memRoom = Number.isFinite(row.totalMemoryQuota) ? Math.floor((row.totalMemoryQuota - row.currentMemoryUsage) / cfg.box.memoryGiB) : quotaRoom;
  return { canStart: Math.max(0, Math.min(need, ownRoom, quotaRoom, memRoom)), quotaKnown: true, freeVcpu: free, note: `${row.currentCpuUsage}/${row.totalCpuQuota} vCPU in use` };
}

/**
 * The full gate, as boxes and steps. Names match `pnpm check:pr` where the check is the same, and the CI `check` job otherwise.
 * Steps on one box run in order; boxes run in parallel. `local` steps run on this Mac (cheap, need local git state).
 */
export function gatePlan(cfg, { versionBump = false } = {}) {
  const checks = [
    ['changelog has entry for version', 'node scripts/release-notes.ts --check'],
    ['README version matches package.json', 'node scripts/check-readme-version.mjs'],
    ['no personal strings in shipped source', 'node scripts/check-personal-strings.mjs'],
    ['fake CLIs match captures', 'pnpm drift:fakes'],
    ['phone protocol compatible', 'node scripts/compat/snapshot.mjs --check'],
    ['changelog fragments valid', 'pnpm --dir packages/protocol exec vitest run test/changelog-fragments.test.ts'],
    ['typecheck (all packages)', 'pnpm typecheck'],
  ];
  // Exactly CI's command (.github/workflows-mac/ci.yml, job `check`): pnpm's default workspace concurrency, not the root script's 1.
  const tests = ['tests (all packages except renderer)', "pnpm -r --if-present --filter '!@idx/renderer' test"];
  const build = [['build', 'pnpm build'], ['headless host smoke', 'node scripts/headless/smoke.mjs']];
  const boxes = [];
  if (cfg.splitTests) {
    boxes.push({ role: 'check', steps: [...checks, ...build] });
    boxes.push({ role: 'tests', steps: [tests] });
  } else {
    boxes.push({ role: 'check', steps: [...checks, tests, ...build] });
  }
  for (let i = 1; i <= cfg.rendererShards; i++) {
    boxes.push({ role: `shard${i}`, steps: [[`renderer tests shard ${i}/${cfg.rendererShards}`, `pnpm --filter @idx/renderer exec vitest run --shard=${i}/${cfg.rendererShards}`]] });
  }
  const local = [];
  if (versionBump) local.push(['rollback schema table', 'node scripts/check-rollback-schemas.mjs']);
  return { boxes: boxes.map((b) => ({ ...b, steps: b.steps.map(([name, cmd]) => ({ name, cmd })) })), local: local.map(([name, cmd]) => ({ name, cmd })) };
}

/** Targeted plan: `--only apps/host` (a package) or `--only apps/host/test/x.test.ts` (a test path), one box. */
export function onlyPlan(target, packageDirs) {
  const t = target.replace(/^\.\//, '').replace(/\/+$/, '');
  const pkg = packageDirs.filter((d) => t === d || t.startsWith(`${d}/`)).sort((a, b) => b.length - a.length)[0];
  if (!pkg) {
    const known = packageDirs.join(', ');
    throw new Error(`--only ${target}: not inside a workspace package (${known})`);
  }
  const rel = t === pkg ? '' : t.slice(pkg.length + 1);
  const steps = [{ name: `typecheck ${pkg}`, cmd: `pnpm --dir ${pkg} run --if-present typecheck` }];
  steps.push(rel
    ? { name: `tests ${t}`, cmd: `pnpm --dir ${pkg} exec vitest run ${rel}` }
    : { name: `tests ${pkg}`, cmd: `pnpm --dir ${pkg} run --if-present test` });
  return { boxes: [{ role: 'only', steps }], local: [] };
}

/** One summary line per finished step, the same shape as check:pr. */
export function summaryLine(name, ok, ms, where) {
  const secs = (ms / 1000).toFixed(1).padStart(6);
  return `${ok === 'skip' ? 'SKIP' : ok ? 'PASS' : 'FAIL'}  ${secs}s  ${name}${where ? `  [${where}]` : ''}`;
}

/** The key shape Daytona uses (dtn_ + 64 hex). Used by the leak test and as a last-line scrub. */
export const KEY_SHAPE = /dtn_[0-9a-f]{64}/;
export const scrubKeyShapes = (text) => String(text).replace(new RegExp(KEY_SHAPE.source, 'g'), 'dtn_[redacted]');

/** IDX-1623: the guards for one provider (OVH has its own caps; its credit is a separate pot). */
export function limitsFor(cfg, provider) {
  if (provider !== 'ovh') return cfg;
  return { ...cfg, runCostCapUsd: cfg.ovh.runCostCapUsd, dailySoftUsd: cfg.ovh.dailySoftUsd, dailyHardUsd: cfg.ovh.dailyHardUsd, maxConcurrentBoxes: cfg.ovh.maxConcurrentBoxes, queueWaitMaxMin: cfg.ovh.queueWaitMaxMin };
}

/** Hourly price a projection uses: the box rate from the config for Daytona; for OVH the worst case until the live catalog price is read. */
export function projectedHourlyUsd(cfg, provider, livePriceUsd = null) {
  if (provider === 'ovh') return Number.isFinite(livePriceUsd) && livePriceUsd > 0 ? livePriceUsd : cfg.ovh.worstCaseHourlyUsd;
  return boxHourlyUsd(cfg, cfg.box);
}

const unk = (v) => (v === undefined || v === null || (typeof v === 'number' && Number.isNaN(v)) ? 'unknown' : v);

/**
 * The always-on usage row (IDX-1623): one per run, appended to the ledger inside the run line as `usage`. Anything not known is the
 * string "unknown", never 0, so a missing number cannot look like a free run.
 */
export function usageRow({ provider, boxes = [], purpose, ticket, agent, setupSeconds, computeSeconds, cost, result, exitCode, teardown, start }) {
  const b = boxes[0] ?? {};
  const billed = boxes.length ? boxes.reduce((s, x) => {
    const a = Date.parse(x.start); const e = Date.parse(x.end ?? '');
    return Number.isNaN(a) || Number.isNaN(e) ? Number.NaN : s + (e - a) / 1000;
  }, 0) : Number.NaN;
  const priced = boxes.filter((x) => x.hourlyUsd !== undefined);
  return {
    time: start, provider, region: unk(b.region), flavor: unk(b.flavor), vcpu: unk(boxes.length ? boxes.reduce((s, x) => s + (x.cpu || 0), 0) : undefined), boxes: boxes.length,
    purpose: unk(purpose), ticket: unk(ticket), agent: unk(agent),
    setupSeconds: unk(setupSeconds), testSeconds: unk(computeSeconds), billedBoxSeconds: unk(Number.isNaN(billed) ? undefined : Math.round(billed)),
    priceUsedUsdPerBoxHour: unk(priced.length ? Math.round((priced.reduce((s, x) => s + x.hourlyUsd, 0) / priced.length) * 10000) / 10000 : undefined),
    priceSource: unk(b.priceSource ?? (provider === 'daytona' ? 'daytona list price in config (scripts/remote/config.mjs rates)' : undefined)),
    estCostUsd: unk(cost?.usd), costUnverified: !!cost?.unverified, exitCode: unk(exitCode),
    deleted: teardown ? (teardown.failed?.length === 0 && Array.isArray(teardown.leftover) && teardown.leftover.length === 0 ? 'yes' : 'NO') : 'unknown',
    result: unk(result),
  };
}
