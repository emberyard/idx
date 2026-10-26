#!/usr/bin/env node
// IDX-491: lists (and with --kill, kills by exact pid) every process whose environment carries IDX_LIVE_TAG=<tag>. Exit 1 if any was found.
//   node scripts/live/sweep.mjs --tag <tag> [--kill] [--grace=4000]
// live-lock.sh runs it after every suite as the post-run check; run it by hand with the tag of a lock run to prove nothing is left.
import { psRows, sweepTagNow, taggedRows } from './reaper.mjs';

const args = process.argv.slice(2);
const tag = args[args.indexOf('--tag') + 1];
if (!args.includes('--tag') || !tag) { console.error('usage: sweep.mjs --tag <tag> [--kill] [--grace=ms]'); process.exit(2); }
const grace = Number(args.find((a) => a.startsWith('--grace='))?.slice(8) ?? 4000);
const left = args.includes('--kill') ? sweepTagNow(tag, { graceMs: grace }) : taggedRows(psRows(), tag, [process.pid, process.ppid]).filter((r) => !/crashpad[-_]handler/.test(r.command));
for (const r of left) console.error(`  pid ${r.pid} pgid ${r.pgid}: ${r.command.replace(/\s+\w+=\S*/g, '').slice(0, 140)}`);
console.log(`sweep: ${left.length} process(es) carry ${tag}${args.includes('--kill') && left.length ? ' (killed by pid)' : ''}`);
process.exit(left.length > 0 ? 1 : 0);
