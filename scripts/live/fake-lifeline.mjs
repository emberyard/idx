// Ticket 1377: test fakes and their keep-alive children must never outlive the test that started them.
// On 23 Nov 2026 the owner's Mac had 332 orphans of `node -e setInterval(() => {}, 1 << 30)` (parent gone, ppid 1): the "MCP server"
// grandchild that fake-claude-sdk / fake-claude-gaps start, left behind whenever its fake was killed without its process group.
//
// One rule for every keep-alive process the repo starts on purpose:
//   - it ends itself when its parent goes away (process.ppid changes, or is launchd's 1 on macOS: a parent that died before the
//     child read its ppid; not on Linux, where a container's host can be pid 1; checked every POLL_MS), and after a hard cap (MAX_LIFE_MS,
//     IDX_FAKE_MAX_LIFE_MS overrides it), whatever else happens;
//   - whoever spawns one kills it when the test ends (`track` + `killTracked` in afterEach/finally; `track` also kills on exit,
//     SIGINT and SIGTERM of the spawner).
// Fakes run as CLIs are copied into scratch bin folders by the live checks, so they cannot import this file: they carry
// LIFELINE_BLOCK verbatim instead, and packages/protocol/test/fake-lifeline.test.ts fails if a copy drifts or a keep-alive skips it.
import { spawn } from 'node:child_process';

export const POLL_MS = 2000;
export const MAX_LIFE_MS = 30 * 60 * 1000;
/** Marker at the start of every keep-alive `node -e` source; scripts/dev/kill-orphan-fakes.mjs matches the whole command line. */
export const KEEPALIVE_MARK = '/*idx-fake-keepalive*/';
const CAP = (ms) => `setTimeout(()=>process.exit(0),Number(process.env.IDX_FAKE_MAX_LIFE_MS)||${ms})`;
const WATCH = `const idxP=process.ppid;setInterval(()=>{if(process.ppid!==idxP||(process.ppid===1&&process.platform==='darwin'))process.exit(0)},${POLL_MS});`;

/**
 * Source for `node -e`: runs `body` first, then stays up (as `setInterval(() => {}, 1 << 30)` did) until its parent goes away or the
 * cap passes. With no body and no options it is exactly KEEPALIVE_CODE, the signature kill-orphan-fakes.mjs knows.
 * `watchParent: false` is only for a test that proves something ELSE kills the process (a group kill): then the parent watch would
 * hide a failure, so the process keeps only its cap (`maxLifeMs`, keep it short) and the test kills it by pid in afterEach.
 */
export function keepAliveCode(body = '', { watchParent = true, maxLifeMs = MAX_LIFE_MS } = {}) {
  const b = body.trim();
  const stay = watchParent ? `${WATCH}${CAP(maxLifeMs)}` : `setInterval(()=>{},${POLL_MS});${CAP(maxLifeMs)}`;
  return `${KEEPALIVE_MARK}${b}${b && !b.endsWith(';') ? ';' : ''}${stay}`;
}
export const KEEPALIVE_CODE = keepAliveCode();

/** The text every CLI fake that stays up carries verbatim (see the header). IDX_KEEPALIVE === KEEPALIVE_CODE. */
export const LIFELINE_BLOCK = [
  '// idx-fake-lifeline v1 (ticket 1377; canonical text: scripts/live/fake-lifeline.mjs, kept identical by packages/protocol/test/fake-lifeline.test.ts).',
  '// This fake ends itself when its parent goes away or after IDX_FAKE_MAX_LIFE_MS (default 30 min); IDX_KEEPALIVE is the `node -e` source for a child that does the same.',
  `const IDX_KEEPALIVE = ${JSON.stringify(KEEPALIVE_CODE)};`,
  `{ const p = process.ppid; setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, ${POLL_MS}).unref(); setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || ${MAX_LIFE_MS}).unref(); }`,
].join('\n');

/** In-process lifeline for a script that can import this file: unref'd, so it never keeps a process up on its own. */
export function lifeline() {
  const p = process.ppid;
  setInterval(() => { if (process.ppid !== p || (process.ppid === 1 && process.platform === 'darwin')) process.exit(0); }, POLL_MS).unref();
  setTimeout(() => process.exit(0), Number(process.env.IDX_FAKE_MAX_LIFE_MS) || MAX_LIFE_MS).unref();
}

const live = new Set();
let hooked = false;
function hook() {
  if (hooked) return;
  hooked = true;
  process.once('exit', () => killTracked());
  for (const sig of ['SIGINT', 'SIGTERM']) {
    process.once(sig, () => {
      killTracked();
      // Keep the default meaning of the signal once our children are gone.
      if (process.listenerCount(sig) === 0) process.kill(process.pid, sig);
    });
  }
}

/** Remember a child so killTracked (and the spawner's exit / SIGINT / SIGTERM) ends it. Returns the child. */
export function track(child) {
  hook();
  live.add(child);
  child.once('exit', () => live.delete(child));
  return child;
}

/** SIGKILL every tracked child that is still running (call from afterEach / finally). */
export function killTracked(signal = 'SIGKILL') {
  for (const c of live) {
    try { if (c.exitCode === null && c.signalCode === null) c.kill(signal); } catch { /* already gone */ }
  }
  live.clear();
}

/** `node -e keepAliveCode(body)`, tracked. Same options as child_process.spawn. */
export function spawnKeepAlive(body = '', options = { stdio: 'ignore' }) {
  return track(spawn(process.execPath, ['-e', keepAliveCode(body)], options));
}
