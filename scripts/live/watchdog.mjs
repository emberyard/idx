#!/usr/bin/env node
// IDX-491: detached watcher started by runGuard (reaper.mjs). Usage: watchdog.mjs <harness pid> <run id>.
// It does nothing while the harness is alive. If the harness disappears without running its exit handlers (SIGKILL), it kills what still
// carries that run's marker, by exact pid, and exits. Its own command line holds only the run id, never the marker text, so it cannot match itself.
import { execFileSync } from 'node:child_process';
import { psRows, watchHarness } from './reaper.mjs';

const [pidArg, runId] = process.argv.slice(2);
const harnessPid = Number(pidArg);
if (!(harnessPid > 1) || !runId) { console.error('usage: watchdog.mjs <harness pid> <run id>'); process.exit(2); }
const alive = (pid) => { try { process.kill(pid, 0); } catch (e) { return e.code === 'EPERM'; } try { return !/^\s*Z/.test(execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' })); } catch { return false; } };
const killed = watchHarness(harnessPid, runId, {
  alive, rows: psRows, kill: (pid, sig) => process.kill(pid, sig), selfPids: [process.pid, process.ppid],
  sleepMs: (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms),
});
if (killed.length > 0) console.error(`watchdog: harness ${harnessPid} died without cleanup; killed ${killed.length} process(es) of run ${runId} by pid: ${killed.join(', ')}`);
