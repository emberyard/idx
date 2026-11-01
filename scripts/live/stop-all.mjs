#!/usr/bin/env node
// End the live run that holds the machine-wide runner lock, then leftover processes from this worktree.
// Kills by exact pid only: SIGTERM, then SIGKILL for anything still alive. Prints each pid.
import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, rmSync, unlinkSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { liveBase, readRunnerOwner, reapStaleRunner, pidAlive, runnerDir } from './runner-lock.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const DEFAULT_REPO = join(HERE, '..', '..');

/** Rows are { pid, ppid, command }. Returns pids: the owner and every descendant, plus orphans of this worktree. */
export function collectStopPids({ ownerPid, rows, worktree }) {
  const alive = new Set(rows.map((r) => r.pid));
  const kids = new Map();
  for (const r of rows) {
    const list = kids.get(r.ppid) ?? [];
    list.push(r.pid);
    kids.set(r.ppid, list);
  }
  const tree = [];
  const seen = new Set();
  const walk = (pid) => {
    if (seen.has(pid)) return;
    seen.add(pid);
    tree.push(pid);
    for (const c of kids.get(pid) ?? []) walk(c);
  };
  if (ownerPid && alive.has(ownerPid)) walk(ownerPid);
  const root = worktree.endsWith('/') ? worktree.slice(0, -1) : worktree;
  const orphans = [];
  for (const r of rows) {
    if (seen.has(r.pid)) continue;
    if (!r.command.includes(root)) continue;
    const parentGone = r.ppid === 1 || !alive.has(r.ppid);
    if (parentGone) orphans.push(r.pid);
  }
  for (const pid of orphans) walk(pid);
  return tree;
}

export function parsePs(text) {
  const rows = [];
  for (const line of String(text).split('\n')) {
    const m = /^\s*(\d+)\s+(\d+)\s+([\s\S]*)$/.exec(line);
    if (!m) continue;
    rows.push({ pid: Number(m[1]), ppid: Number(m[2]), command: m[3] });
  }
  return rows;
}

function listProcesses() {
  const text = execFileSync('ps', ['-axo', 'pid=,ppid=,command='], { encoding: 'utf8' });
  return parsePs(text);
}

export function ticketPid(name) {
  const pid = Number(String(name).split('-').pop());
  return Number.isInteger(pid) && pid > 0 ? pid : 0;
}

/** Queue tickets and slot dirs whose owner pid is one stop-all killed. */
export function pathsForKilledPids({ queueNames, slots, pids }) {
  const set = new Set(pids);
  return {
    tickets: queueNames.filter((n) => set.has(ticketPid(n))),
    slots: slots.filter((s) => set.has(s.pid)).map((s) => s.name),
  };
}

function queueNames(base) {
  try { return readdirSync(join(base, 'queue')); } catch { return []; }
}

function dropKilledState(base, pids) {
  const owned = pathsForKilledPids({ queueNames: queueNames(base), slots: slotOwnerPids(base), pids });
  for (const name of owned.tickets) {
    try {
      unlinkSync(join(base, 'queue', name));
      console.log(`[stop-all] removed queue ticket ${name}`);
    } catch { /* already gone */ }
  }
  for (const name of owned.slots) {
    rmSync(join(base, name), { recursive: true, force: true });
    console.log(`[stop-all] removed ${name}`);
  }
}

function slotOwnerPids(base) {
  const pids = [];
  let names = [];
  try { names = readdirSync(base); } catch { return pids; }
  for (const name of names) {
    if (!/^slot-\d+$/.test(name)) continue;
    try {
      const pid = Number(readFileSync(join(base, name, 'owner'), 'utf8').trim().split(/\s+/)[0]);
      if (pid > 0) pids.push({ name, pid });
    } catch { /* slot dir mid-write */ }
  }
  return pids;
}

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

async function signalExact(pids, sig, kill = process.kill) {
  const sent = [];
  for (const pid of pids) {
    try {
      kill(pid, sig);
      sent.push(pid);
      console.log(`[stop-all] ${sig} ${pid}`);
    } catch (err) {
      if (err?.code !== 'ESRCH') console.log(`[stop-all] ${sig} ${pid} failed: ${err?.code || err?.message || err}`);
    }
  }
  return sent;
}

export async function stopAll({ repo = DEFAULT_REPO, env = process.env, kill = process.kill, list = listProcesses, pause = () => sleep(1000) } = {}) {
  const base = liveBase(env);
  const owner = reapStaleRunner(base, pidAlive);
  const ownerPid = owner && !owner.pending ? owner.pid : 0;
  const rows = list().filter((r) => r.pid !== process.pid);
  const tree = new Set(collectStopPids({ ownerPid, rows, worktree: repo }));
  for (const slot of slotOwnerPids(base)) {
    if (tree.has(slot.pid)) tree.add(slot.pid);
  }
  const pids = [...tree];
  if (pids.length === 0 && !ownerPid) {
    console.log('[stop-all] nothing to kill');
    return { killed: [], ownerPid: 0 };
  }
  if (ownerPid) console.log(`[stop-all] runner lock owner pid ${ownerPid}`);
  await signalExact(pids, 'SIGTERM', kill);
  await pause();
  const still = pids.filter((pid) => {
    try { kill(pid, 0); return true; } catch { return false; }
  });
  await signalExact(still, 'SIGKILL', kill);
  dropKilledState(base, pids);
  if (ownerPid && existsSync(runnerDir(base))) {
    const cur = readRunnerOwner(runnerDir(base));
    if (!cur || cur.pid === ownerPid) {
      rmSync(runnerDir(base), { recursive: true, force: true });
      console.log('[stop-all] removed runner lock');
    }
  }
  console.log(`[stop-all] killed ${pids.length} pid(s)`);
  return { killed: pids, ownerPid };
}

if (process.argv[1] && fileURLToPath(import.meta.url) === process.argv[1]) {
  const i = process.argv.indexOf('--repo');
  const repo = i >= 0 ? process.argv[i + 1] : DEFAULT_REPO;
  await stopAll({ repo });
}
