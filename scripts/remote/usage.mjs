#!/usr/bin/env node
// IDX-1623: `pnpm remote:usage [--days N] [--provider daytona|ovh]` reads the run ledger and prints one table per day and provider:
// runs, box minutes, estimated cost, failures, boxes left behind. Then the live OVH credit balance when it can be read, and what
// that balance funds until it expires. The ledger rows come from every check:remote / remote:box run (field `usage`); a run line from
// before this field existed is shown with its numbers where it has them and "unknown" where it does not (never 0).
import { loadConfig } from './config.mjs';
import { NoKeyError } from './credentials.mjs';
import { readLedger } from './ledger.mjs';
import { openProvider } from './provider.mjs';

const dayOf = (iso) => String(iso ?? '').slice(0, 10) || 'unknown';

/** Pure: ledger lines -> rows per (day, provider). */
export function summarize(entries, { days = 14, now = new Date() } = {}) {
  const since = new Date(now.getTime() - days * 86400_000).toISOString().slice(0, 10);
  const rows = new Map();
  for (const e of entries) {
    if (e.type !== 'run') continue;
    const day = dayOf(e.usage?.time ?? e.start);
    if (day !== 'unknown' && day < since) continue;
    const provider = e.provider ?? e.usage?.provider ?? 'daytona';
    const key = `${day}|${provider}`;
    const r = rows.get(key) ?? { day, provider, runs: 0, boxSeconds: 0, boxSecondsUnknown: 0, costUsd: 0, costUnknown: 0, failures: 0, left: 0 };
    r.runs++;
    const billed = e.usage?.billedBoxSeconds ?? (e.cost?.boxSeconds ?? 'unknown');
    if (typeof billed === 'number') r.boxSeconds += billed; else r.boxSecondsUnknown++;
    const cost = e.usage?.estCostUsd ?? e.cost?.usd;
    if (typeof cost === 'number') r.costUsd += cost; else r.costUnknown++;
    if (e.result && e.result !== 'pass' && !String(e.result).startsWith('not-configured') && !String(e.result).startsWith('blocked')) r.failures++;
    if ((e.teardown?.failed?.length ?? 0) > 0 || (Array.isArray(e.teardown?.leftover) && e.teardown.leftover.length > 0) || e.usage?.deleted === 'NO') r.left++;
    rows.set(key, r);
  }
  return [...rows.values()].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : a.provider.localeCompare(b.provider)));
}

export function formatRows(rows) {
  const head = ['day', 'provider', 'runs', 'box min', 'est USD', 'failures', 'left behind'];
  const body = rows.map((r) => [r.day, r.provider, r.runs, `${(r.boxSeconds / 60).toFixed(1)}${r.boxSecondsUnknown ? ` (+${r.boxSecondsUnknown} unknown)` : ''}`, `${r.costUsd.toFixed(3)}${r.costUnknown ? ` (+${r.costUnknown} unknown)` : ''}`, r.failures, r.left]);
  const w = head.map((h, i) => Math.max(h.length, ...body.map((b) => String(b[i]).length)));
  const line = (c) => c.map((v, i) => String(v).padEnd(w[i])).join('  ');
  return [line(head), line(w.map((n) => '-'.repeat(n))), ...body.map(line)].join('\n');
}

/** Pure: how many runs of the typical cost the balance funds until it expires. */
export function funding({ balanceUsd, expires, medianRunUsd, now = new Date() }) {
  if (!(balanceUsd > 0) || !(medianRunUsd > 0) || !expires) return null;
  const daysLeft = Math.max(0, (Date.parse(expires) - now.getTime()) / 86400_000);
  const runs = Math.floor(balanceUsd / medianRunUsd);
  return { runs, daysLeft: Math.floor(daysLeft), perDay: daysLeft > 0 ? Math.floor(runs / daysLeft) : null };
}

async function main() {
  const argv = process.argv.slice(2);
  const days = argv.includes('--days') ? Number(argv[argv.indexOf('--days') + 1]) : 14;
  const only = argv.includes('--provider') ? argv[argv.indexOf('--provider') + 1] : null;
  const cfg = loadConfig();
  const entries = readLedger(cfg.ledgerPath);
  let rows = summarize(entries, { days });
  if (only) rows = rows.filter((r) => r.provider === only);
  console.log(`remote:usage  ledger ${cfg.ledgerPath}  last ${days} day(s)  (estimates from list prices; the OVH proof is the monthly bill line "Cloud credit usage")`);
  console.log(rows.length ? formatRows(rows) : 'no runs recorded in that window');
  console.log('\nCredit');
  console.log('  daytona: balance not readable by this tool (read it in the Daytona dashboard)');
  try {
    const prov = openProvider(cfg, 'ovh');
    const price = await prov.client.price();
    const bals = await prov.client.creditBalances();
    const perUsd = cfg.ovh.fx.perUsd;
    const ovhRuns = entries.filter((e) => e.type === 'run' && e.provider === 'ovh' && e.purpose === 'gate' && e.result === 'pass' && typeof e.cost?.usd === 'number').map((e) => e.cost.usd).sort((a, b) => a - b);
    const med = ovhRuns.length ? ovhRuns[Math.floor(ovhRuns.length / 2)] : null;
    for (const b of bals) {
      const usd = b.value !== null && perUsd[b.currency] ? b.value / perUsd[b.currency] : null;
      const f = usd !== null ? funding({ balanceUsd: usd, expires: b.expires, medianRunUsd: med }) : null;
      console.log(`  ovh ${b.name}: ${b.value} ${b.currency}${usd !== null ? ` (about $${usd.toFixed(0)})` : ''}, expires ${b.expires ?? 'unknown'}, read ${new Date().toISOString()}${f ? `; at $${med.toFixed(3)} per full gate that is ${f.runs} runs, about ${f.perDay}/day for ${f.daysLeft} days` : '; no passing OVH gate run yet to price a run'}`);
    }
    if (!price.known) console.log(`  ovh price unknown: ${price.reason}`);
  } catch (e) {
    console.log(`  ovh: ${e instanceof NoKeyError ? 'not set up on this machine' : `not readable (${String(e.message).slice(0, 120)})`}`);
  }
}

if (process.argv[1]?.endsWith('usage.mjs')) main().catch((e) => { console.error(`remote:usage: ${e.message}`); process.exit(2); });
