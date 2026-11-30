#!/usr/bin/env node
// Ticket 1377: list (default) or end (--kill) the keep-alive processes the repo's test fakes left behind.
//
//   node scripts/dev/kill-orphan-fakes.mjs          # list them, change nothing
//   node scripts/dev/kill-orphan-fakes.mjs --kill   # SIGTERM them, then SIGKILL any still there 2 s later
//
// A process is touched ONLY when both hold:
//   1. its command line is exactly `<path>/node -e <signature>`, where the signature is the repo's fake keep-alive source: the old
//      `setInterval(() => {}, 1 << 30)` (fake-claude-sdk / fake-claude-gaps before ticket 1377) or KEEPALIVE_CODE from
//      scripts/live/fake-lifeline.mjs (which already ends itself; listed in case the parent watch ever fails);
//   2. its parent is gone (ppid 1: adopted by launchd/init).
// Nothing else is ever signalled, and every pid is checked again right before it is signalled (a reused pid is skipped).
import { execFileSync } from 'node:child_process';
import { basename } from 'node:path';
import { pathToFileURL } from 'node:url';
import { KEEPALIVE_CODE } from '../live/fake-lifeline.mjs';

export const SIGNATURES = Object.freeze(['setInterval(() => {}, 1 << 30)', KEEPALIVE_CODE]);

/** Pure: does this `ps` command line belong to a repo fake keep-alive? (exact match, no prefix or suffix) */
export function isFakeKeepAlive(command) {
  for (const sig of SIGNATURES) {
    const tail = ` -e ${sig}`;
    if (!command.endsWith(tail)) continue;
    const exe = command.slice(0, -tail.length);
    if (exe && !/\s/.test(exe) && basename(exe) === 'node') return true;
  }
  return false;
}

/** Pure: rows of `ps -axo pid=,ppid=,command=` that are orphaned fake keep-alives. */
export function findOrphans(psText) {
  return psText.split('\n')
    .map((l) => /^\s*(\d+)\s+(\d+)\s+(.*)$/.exec(l))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] }))
    .filter((r) => r.ppid === 1 && isFakeKeepAlive(r.command));
}

const ps = () => execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
const stillOrphan = (pid) => findOrphans(ps()).some((r) => r.pid === pid);

async function main() {
  const kill = process.argv.includes('--kill');
  const rows = findOrphans(ps());
  for (const r of rows) process.stdout.write(`${r.pid}\t${r.command}\n`);
  process.stdout.write(`${rows.length} orphaned fake keep-alive process${rows.length === 1 ? '' : 'es'}${kill ? '' : ' (listing only; --kill ends them)'}\n`);
  if (!kill || rows.length === 0) return;
  let ended = 0;
  for (const r of rows) {
    if (!stillOrphan(r.pid)) continue;
    try { process.kill(r.pid, 'SIGTERM'); ended++; } catch { /* already gone */ }
  }
  await new Promise((res) => setTimeout(res, 2000));
  for (const r of rows) {
    if (!stillOrphan(r.pid)) continue;
    try { process.kill(r.pid, 'SIGKILL'); } catch { /* already gone */ }
  }
  const left = findOrphans(ps()).filter((r) => rows.some((x) => x.pid === r.pid)).length;
  process.stdout.write(`signalled ${ended}; still running: ${left}\n`);
  if (left > 0) process.exitCode = 1;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
