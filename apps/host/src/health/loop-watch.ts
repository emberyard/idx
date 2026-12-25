import { performance } from 'node:perf_hooks';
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

/** The running watch, for `section` (ticket 2007). */
let current: Pick<LoopWatch, 'enter' | 'leave'> | null = null;

/**
 * Ticket 2007: names a synchronous piece of work that runs after an `await` (a background read), so a stall there is not "no named task".
 * With no watch it only runs `fn`.
 */
export function section<T>(name: string, fn: () => T): T {
  const w = current;
  if (!w) return fn();
  w.enter(name);
  try { return fn(); } finally { w.leave(); }
}

const WORKER = `
const { workerData } = require('node:worker_threads');
const fs = require('node:fs');
const { sab, file, blockedMs, pollMs, nameAt, slot, profile } = workerData;
const f = new Float64Array(sab, 0, 4);
const b = new Uint8Array(sab);
const read = (i) => { const o = nameAt + i * slot; const n = b[o]; return Buffer.from(b.subarray(o + 1, o + 1 + n)).toString('utf8'); };
const line = (level, msg) => { try { fs.appendFileSync(file, JSON.stringify({ ts: new Date().toISOString(), level, component: 'host', msg }) + '\\n'); } catch {} };
const secs = (ms) => (ms / 1000).toFixed(1) + ' s';
let reported = false; let since = 0; let names = new Set();
// IDX-1670: a stall inside no named call or timer (a promise step, an I/O callback) is named by the V8 sampling profiler. It runs all the time at a coarse
// interval (it samples from its own thread, so a held main thread is still sampled), is cut and thrown away every cycleMs, and when a stall ends it is cut
// once more and the samples of the stall are read: the busiest call chains by self time. Function names and file:line only, never a value or a text.
const inspector = require('node:inspector');
let ps = null; let cutting = false;
const base = (u) => { const i = Math.max(u.lastIndexOf('/'), u.lastIndexOf(String.fromCharCode(92))); return i >= 0 ? u.slice(i + 1) : u; };
const post = (method, params) => new Promise((res, rej) => { ps.post(method, params, (e, r) => (e ? rej(e) : res(r))); });
async function profStart() {
  ps = new inspector.Session(); ps.connectToMainThread();
  await post('Profiler.enable'); await post('Profiler.setSamplingInterval', { interval: profile.sampleUs }); await post('Profiler.start');
}
async function cut() { const r = await post('Profiler.stop'); const at = Date.now(); await post('Profiler.start'); return { p: r.profile, at }; }
function label(nodes, id) {
  const out = [];
  for (let n = nodes.get(id); n && out.length < profile.frames; n = nodes.get(n.parent)) {
    const c = n.callFrame; if (c.functionName === '(root)') break;
    out.push((c.functionName || 'anonymous') + (c.url ? ' (' + base(c.url) + ':' + (c.lineNumber + 1) + ')' : ''));
  }
  return out.join(' < ');
}
function describe(p, at, from, to) {
  const nodes = new Map(p.nodes.map((n) => [n.id, n]));
  for (const n of p.nodes) for (const c of n.children || []) nodes.get(c).parent = n.id;
  const hits = new Map(); let total = 0; let t = p.startTime;
  for (let i = 0; i < p.samples.length; i++) {
    t += p.timeDeltas[i];
    const wall = at - (p.endTime - t) / 1000;
    if (wall < from || wall > to) continue;
    total++; const k = label(nodes, p.samples[i]); hits.set(k, (hits.get(k) || 0) + 1);
  }
  if (total === 0) return 'no profile samples fell inside the stall';
  const top = [...hits].filter(([k]) => k !== '(idle)').sort((a, b) => b[1] - a[1]).slice(0, profile.lines);
  return 'busiest code (' + total + ' samples): ' + top.map(([k, n]) => Math.round((100 * n) / total) + '% ' + k).join('; ');
}
async function afterStall(from, to) {
  if (!ps || cutting) return; cutting = true;
  try { const { p, at } = await cut(); line('warn', 'event loop stall profile: ' + describe(p, at, from - 250, to + 250)); } catch {} finally { cutting = false; }
}
if (profile.sampleUs > 0) {
  profStart().then(() => {
    setInterval(() => { if (reported || cutting) return; cutting = true; cut().catch(() => {}).finally(() => { cutting = false; }); }, profile.cycleMs).unref();
  }).catch(() => { ps = null; });
}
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
    const from = since; const to = now;
    line('warn', 'event loop was blocked for ' + secs(now - since) + (names.size ? ' inside ' + [...names].join(', ') : ' (no named task)'));
    names = new Set();
    void afterStall(from, to);
  }
}, pollMs);
`;

function put(view: Uint8Array, slot: number, name: string): void {
  const o = NAME_AT + slot * SLOT;
  const bytes = Buffer.from(name.slice(0, L.nameBytes), 'utf8').subarray(0, L.nameBytes);
  view.set(bytes, o + 1);
  view[o] = bytes.length;
}

/**
 * IDX-1900: the pauses too short for the watch thread (`pauses.minMs` up to `blockedMs`): every chat waits through each of them, and none was ever
 * logged. The host thread notes them itself and writes one line per `pauses.everyMs` at most, only when there were any: how many, how long in all,
 * and the places that held it longest. The words must not read like the watch's own ("event loop blocked"): the desktop looks for those.
 */
export class PauseNotes {
  private places = new Map<string, { n: number; total: number; max: number }>();
  private timer: ReturnType<typeof setTimeout> | null = null;
  constructor(private readonly write: (line: string) => void, private readonly blockedMs: number, private readonly p: { minMs: number; everyMs: number; names: number } = L.pauses) {}

  add(name: string, ms: number): void {
    if (ms < this.p.minMs || ms >= this.blockedMs) return; // longer: the watch thread has its own two lines and a profile
    const x = this.places.get(name) ?? { n: 0, total: 0, max: 0 };
    this.places.set(name, { n: x.n + 1, total: x.total + ms, max: Math.max(x.max, ms) });
    if (this.timer) return;
    this.timer = setTimeout(() => { this.flush(); }, this.p.everyMs);
    this.timer.unref();
  }

  flush(): void {
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    if (this.places.size === 0) return;
    const all = [...this.places].sort((a, b) => b[1].total - a[1].total);
    this.places = new Map();
    const ms = (v: number): string => `${Math.round(v)} ms`;
    const n = all.reduce((sum, [, x]) => sum + x.n, 0);
    const total = all.reduce((sum, [, x]) => sum + x.total, 0);
    const top = all.slice(0, this.p.names).map(([name, x]) => `${x.n}x inside ${name} (longest ${ms(x.max)}, ${ms(x.total)} in all)`);
    const more = all.length - top.length;
    this.write(`short engine pauses of ${ms(this.p.minMs)} or more: ${n}, ${ms(total)} in all: ${top.join('; ')}${more > 0 ? `; and ${more} more places` : ''}`);
  }
}

/** `file` is the host log (`host.jsonl`). Returns a no-op watch when threads are not available. */
export function startLoopWatch(file: string, hooks: { onError?: (err: unknown) => void; /** IDX-1900: takes the line about short pauses (absent = not noted). */ onPauses?: (line: string) => void; blockedMs?: number; pollMs?: number; profile?: Partial<typeof L.profile> | false } = {}): LoopWatch {
  const sab = new SharedArrayBuffer(SIZE);
  const f = new Float64Array(sab, 0, 4);
  const b = new Uint8Array(sab);
  f[0] = Date.now();
  let worker: Worker | null = null;
  try {
    worker = new Worker(WORKER, { eval: true, workerData: { sab, file, blockedMs: hooks.blockedMs ?? L.blockedMs, pollMs: hooks.pollMs ?? L.pollMs, nameAt: NAME_AT, slot: SLOT, profile: hooks.profile === false ? { ...L.profile, sampleUs: 0 } : { ...L.profile, ...hooks.profile } } });
    worker.on('error', (err) => { hooks.onError?.(err); });
    worker.unref();
  } catch (err) { hooks.onError?.(err); }
  /** Sections nest (a broadcast inside a call): the innermost name is shown, and leaving it shows the one outside again. */
  const stack: string[] = [];
  const pauses = hooks.onPauses ? new PauseNotes(hooks.onPauses, hooks.blockedMs ?? L.blockedMs) : null;
  /** When the outermost section began, and the thread's busy time at the last beat. */
  let began = 0;
  let busy = performance.eventLoopUtilization().active;
  let lastCall = '';
  const beat = setInterval(() => {
    const now = Date.now();
    if (pauses) {
      // Late with no section to name (a promise step, an I/O callback). Only when the thread was busy for it: a sleeping or throttled Mac is not a pause.
      const active = performance.eventLoopUtilization().active;
      const late = Math.min(now - f[0]! - L.beatMs, active - busy);
      busy = active;
      if (stack.length === 0) pauses.add(`no named task${lastCall ? `, last call ${lastCall}` : ''}`, late);
    }
    f[0] = now;
  }, L.beatMs);
  beat.unref();
  const watch: LoopWatch = {
    enter(name) { if (stack.length === 0) began = Date.now(); stack.push(name); put(b, 0, name); f[1] = Date.now(); },
    leave() {
      const name = stack.pop();
      const top = stack[stack.length - 1];
      if (top === undefined) { f[1] = 0; f[0] = Date.now(); if (name !== undefined) pauses?.add(name, f[0] - began); } else put(b, 0, top);
    },
    call(name) { put(b, 1, name); f[2] = Date.now(); lastCall = name; },
    stop() { if (current === watch) current = null; clearInterval(beat); pauses?.flush(); void worker?.terminate(); },
  };
  current = watch;
  return watch;
}
