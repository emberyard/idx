import { mkdtempSync, readFileSync, existsSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { describe, expect, it } from 'vitest';
import { startLoopWatch } from '../src/health/loop-watch.js';
import { nameTimers } from '../src/health/timer-names.js';

/** IDX-1670: a stall inside a timer or a promise step is named in the host log; it used to read "no named task". */
const spin = (ms: number): void => { const t = Date.now(); while (Date.now() - t < ms) { /* hold the thread */ } };
const wait = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms));
const logOf = (f: string): string => (existsSync(f) ? readFileSync(f, 'utf8') : '');
async function until(f: string, re: RegExp, ms = 6000): Promise<string> {
  const end = Date.now() + ms;
  while (Date.now() < end) { const t = logOf(f); if (re.test(t)) return t; await wait(50); }
  return logOf(f);
}

describe('the stall watch names timers and the code that holds the thread', () => {
  it('a timer callback that holds the thread is named with its callback and where it was made', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'idx-1670-')), 'host.jsonl');
    const watch = startLoopWatch(file, { blockedMs: 200, pollMs: 25, profile: false });
    const restore = nameTimers(watch);
    try {
      setTimeout(function nightlyScanForTest() { spin(700); }, 20);
      const text = await until(file, /was blocked for/);
      expect(text).toMatch(/inside timer nightlyScanForTest from .*loop-watch-names\.test\.ts:\d+/);
      expect(text).not.toMatch(/no named task/);
    } finally { restore(); watch.stop(); }
  });

  it('the timers still behave: arguments, clearing, unref, promisify and restore', async () => {
    const before = globalThis.setTimeout;
    const watch = startLoopWatch(join(mkdtempSync(join(tmpdir(), 'idx-1670-')), 'h.jsonl'), { profile: false });
    const restore = nameTimers(watch);
    try {
      expect(globalThis.setTimeout).not.toBe(before);
      const got: unknown[] = [];
      setTimeout((a: unknown, b: unknown) => { got.push(a, b); }, 5, 1, 2);
      const gone = setTimeout(() => { got.push('cleared'); }, 5); clearTimeout(gone);
      const iv = setInterval(() => { got.push('tick'); }, 5); iv.unref(); await wait(40); clearInterval(iv);
      expect(got.slice(0, 2)).toEqual([1, 2]);
      expect(got).not.toContain('cleared');
      expect(got).toContain('tick');
      await promisify(setTimeout)(5);
    } finally { restore(); watch.stop(); }
    expect(globalThis.setTimeout).toBe(before);
  });

  it('a stall in no call and no timer (a promise step) is named by the busiest code the profiler saw', async () => {
    const file = join(mkdtempSync(join(tmpdir(), 'idx-1670-')), 'host.jsonl');
    const watch = startLoopWatch(file, { blockedMs: 200, pollMs: 25, profile: { sampleUs: 1000 } });
    try {
      await wait(50);
      await Promise.resolve().then(function holdTheThreadForTest() { spin(1200); });
      const text = await until(file, /busiest code/);
      expect(text).toMatch(/busiest code .*(spin|holdTheThreadForTest) \(/);
    } finally { watch.stop(); }
  });
});
