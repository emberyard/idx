import { Worker } from 'node:worker_threads';
import { HEALTH } from '@idx/protocol/config';

/**
 * IDX-1601: names whatever holds the host's single thread.
 *
 * The host answers a ping on the same thread that runs every call, so a long synchronous task makes it miss its pings and the desktop
 * kills it, and a killed host never gets to say what it was doing. This watch runs on a SECOND thread: the host thread writes a heartbeat
 * and the name of the call or task it is inside (shared memory, no messages); the watch thread reads them. When the heartbeat stops for
 * `HEALTH.loopWatch.blockedMs` it writes one line to the host log at once ("event loop blocked for 2.3 s inside usage.activity"), and when
 * the heartbeat comes back it writes one line with the whole length. Names only: no parameters, no text of any chat.
 */
const L = HEALTH.loopWatch;
/** Shared layout (Float64): [0] last heartbeat, [1] when the current task began (0 = none), [2] when the last call began. Then two name slots. */
const NAME_AT = 8 * 4;
const SLOT = L.nameBytes + 1;
const SIZE = NAME_AT + SLOT * 2;

export interface LoopWatch {
  /** The host thread enters a named synchronous section. Call `leave` when the synchronous part ends. Sections nest: the newest name is shown. */
  enter(name: string): void;
  leave(): void;
  /** A call began (kept as context when the stall is inside a timer and no call is running). */
  call(name: string): void;
  stop(): void;
}

const WORKER = `
const { workerData } = require('node:worker_threads');
const fs = require('node:fs');
const { sab, file, blockedMs, pollMs, nameAt, slot } = workerData;
const f = new Float64Array(sab, 0, 4);
const b = new Uint8Array(sab);
const read = (i) => { const o = nameAt + i * slot; const n = b[o]; return Buffer.from(b.subarray(o + 1, o + 1 + n)).toString('utf8'); };
const line = (level, msg) => { try { fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), level, component: 'host', msg }) + '\\n'); } catch {} };
const secs = (ms) => (ms / 1000).toFixed(1) + ' s';
let reported = false; let since = 0; let names = new Set();
setInterval(() => {
  const now = Date.now(); const beat = f[0]; if (beat === 0) return;
  const late = now - beat;
  const task = f[1] > 0 ? read(0) : '';
  if (late >= blockedMs) {
    if (task) names.add(task);
    if (!reported) {
      reported = true; since = beat;
      const lastCall = f[2] > 0 ? read(1) : '';
      line('warn', 'event loop blocked for over ' + secs(blockedMs) + ' inside ' + (task || 'no named task') + (task ? '' : lastCall ? ' (the last call to start, ' + secs(now - f[2]) + ' ago, was ' + lastCall + ')' : ''));
    }
  } else if (reported) {
    reported = false;
    line('warn', 'event loop was blocked for ' + secs(now - since) + (names.size ? ' inside ' + [...names].join(', ') : ' (no named task)'));
    names = new Set();
  }
}, pollMs);
`;

function put(view: Uint8Array, slot: number, name: string): void {
  const o = NAME_AT + slot * SLOT;
  const bytes = Buffer.from(name.slice(0, L.nameBytes), 'utf8').subarray(0, L.nameBytes);
  view.set(bytes, o + 1);
  view[o] = bytes.length;
}

/** `file` is the host log (`host.jsonl`). Returns a no-op watch when threads are not available. */
export function startLoopWatch(file: string, hooks: { onError?: (err: unknown) => void; blockedMs?: number; pollMs?: number } = {}): LoopWatch {
  const sab = new SharedArrayBuffer(SIZE);
  const f = new Float64Array(sab, 0, 4);
  const b = new Uint8Array(sab);
  f[0] = Date.now();
  let worker: Worker | null = null;
  try {
    worker = new Worker(WORKER, { eval: true, workerData: { sab, file, blockedMs: hooks.blockedMs ?? L.blockedMs, pollMs: hooks.pollMs ?? L.pollMs, nameAt: NAME_AT, slot: SLOT } });
    worker.on('error', (err) => { hooks.onError?.(err); });
    worker.unref();
  } catch (err) { hooks.onError?.(err); }
  /** Sections nest (a broadcast inside a call): the innermost name is shown, and leaving it shows the one outside again. */
  const stack: string[] = [];
  const beat = setInterval(() => { f[0] = Date.now(); }, L.beatMs);
  beat.unref();
  return {
    enter(name) { stack.push(name); put(b, 0, name); f[1] = Date.now(); },
    leave() {
      stack.pop();
      const top = stack[stack.length - 1];
      if (top === undefined) { f[1] = 0; f[0] = Date.now(); } else put(b, 0, top);
    },
    call(name) { put(b, 1, name); f[2] = Date.now(); },
    stop() { clearInterval(beat); void worker?.terminate(); },
  };
}
