import type { LoopWatch } from './loop-watch.js';

/**
 * IDX-1670: names every timer callback for the stall watch. A stall inside a timer used to read "no named task" (only RPC calls were named), so the log
 * said which call started last but never which timer was running. Each `setTimeout` / `setInterval` callback now runs inside a watch section called
 * "timer <callback name> from <function that scheduled it> (file:line)". The place is read once when the timer is made (a short stack), never when it fires.
 * Names and places only. Only the synchronous part of a callback is named: the thread is held by that part.
 */
const MAX_NAME = 110;

/** "SignalsService.start (signals-service.ts:77)": the first stack line that is not this file or Node itself. */
export function callSite(stack: string | undefined): string {
  for (const raw of (stack ?? '').split('\n').slice(1)) {
    const l = raw.trim();
    if (!l.startsWith('at ') || l.includes('timer-names') || l.includes('node:internal') || l.includes('(node:')) continue;
    const m = /^at (?:(.*?) \()?(?:file:\/\/)?(.*?):(\d+):\d+\)?$/.exec(l);
    if (!m) continue;
    const file = m[2]!.slice(Math.max(m[2]!.lastIndexOf('/'), m[2]!.lastIndexOf('\\')) + 1);
    return `${m[1] ? `${m[1]} ` : ''}(${file}:${m[3]})`.replace(/^new /, '');
  }
  return 'unknown place';
}

export function labelFor(fn: { name: string }, stack: string | undefined): string {
  return `timer ${fn.name || 'anonymous'} from ${callSite(stack)}`.slice(0, MAX_NAME);
}

/** Wraps the global `setTimeout` and `setInterval`. Returns a function that puts the originals back. */
export function nameTimers(watch: Pick<LoopWatch, 'enter' | 'leave'>): () => void {
  const realTimeout = globalThis.setTimeout;
  const realInterval = globalThis.setInterval;
  const wrap = (fn: (...a: unknown[]) => unknown): ((...a: unknown[]) => unknown) => {
    const keep = Error.stackTraceLimit;
    Error.stackTraceLimit = 6;
    const label = labelFor(fn, new Error().stack);
    Error.stackTraceLimit = keep;
    return function named(this: unknown, ...a: unknown[]): unknown {
      watch.enter(label);
      try { return fn.apply(this, a); } finally { watch.leave(); }
    };
  };
  const patch = <T extends typeof setTimeout | typeof setInterval>(real: T): T => {
    const patched = function (this: unknown, fn: unknown, ...rest: unknown[]): unknown {
      return (real as unknown as (...a: unknown[]) => unknown).call(this, typeof fn === 'function' ? wrap(fn as (...a: unknown[]) => unknown) : fn, ...rest);
    } as unknown as T;
    // `util.promisify(setTimeout)` and `setTimeout.name` read these: keep them.
    for (const k of Reflect.ownKeys(real)) { try { Object.defineProperty(patched, k, Object.getOwnPropertyDescriptor(real, k)!); } catch { /* not copyable */ } }
    return patched;
  };
  globalThis.setTimeout = patch(realTimeout);
  globalThis.setInterval = patch(realInterval);
  return () => { globalThis.setTimeout = realTimeout; globalThis.setInterval = realInterval; };
}
