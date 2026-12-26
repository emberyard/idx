import { describeStopError, STOP_ERROR, TOOL_FAILURE } from './config.js';

/** Source files named in a test runner's FAIL lines or a stack frame. */
const FILE_TOKEN = /^[\w@./\\-]*[\w-]\.(?:test|spec)?\.?(?:[cm]?[jt]sx?|py|go|rs|java|kt|rb|php|swift|cs)$/;
const FRAME = /([\w.-]+\.(?:ts|tsx|js|jsx|mjs|py|go|rs)):(\d+)/g;

const base = (path: string): string => path.split(/[\\/]/).pop() ?? path;
const unique = <T,>(xs: readonly T[]): T[] => [...new Set(xs)];

interface Facts { count: number | null; files: string[] }

/** The failed-test count a runner states itself: jest and vitest "Tests: N failed", pytest "N failed, M passed in 0.4s". Null when absent or mixed with errors. */
function statedCount(lines: readonly string[]): number | null {
  for (const l of lines) {
    const t = l.trim();
    const m = /^Tests:?\s+(\d+) failed\b/.exec(t);
    if (m) return Number(m[1]);
    const py = /^=*\s*(?:\d+ \w+, )*?(\d+) failed\b.*\bin [\d.]+s\b/.exec(t);
    if (py && !/\berrors?\b/.test(t)) return Number(py[1]);
  }
  return null;
}

/** Test runners' own FAIL lines: counts (test-level lines only, repeats of one line counted once) and the files named. */
function testFacts(text: string): Facts | null {
  const lines = text.split('\n');
  const testLevel = new Set<string>();
  const files: string[] = [];
  let sawFail = false;
  for (const raw of lines) {
    const l = raw.trim();
    // jest "FAIL ./a.test.js", vitest "FAIL  a.test.ts > suite > name"
    const fail = /^FAIL\s+(?:\|[^|]*\|\s*)?(\S+)(.*)$/.exec(l);
    if (fail && FILE_TOKEN.test(fail[1]!)) {
      sawFail = true;
      files.push(base(fail[1]!));
      if (/^\s*[>›]/.test(fail[2]!)) testLevel.add(l.replace(/\s+/g, ' '));
      continue;
    }
    // pytest "FAILED path/test_a.py::test_x - message"
    const py = /^FAILED\s+(\S+?)::(\S+)/.exec(l);
    if (py && FILE_TOKEN.test(py[1]!)) { sawFail = true; files.push(base(py[1]!)); testLevel.add(`${py[1]}::${py[2]}`); continue; }
    // TAP "not ok 3 - name"
    if (/^not ok\b/.test(l)) { sawFail = true; testLevel.add(l); }
  }
  const stated = statedCount(lines);
  if (!sawFail && stated === null) return null;
  return { count: stated ?? (testLevel.size > 0 ? testLevel.size : null), files: unique(files) };
}

/** The first stack frame that is the project's own file (never a package under node_modules). */
function ownFrame(text: string): string | null {
  for (const l of text.split('\n')) {
    if (/node_modules|node:internal/.test(l)) continue;
    FRAME.lastIndex = 0;
    const m = FRAME.exec(l);
    if (m) return m[1]!;
  }
  return null;
}

const STOP_WORDS: ReadonlySet<string> = new Set([...Object.values(STOP_ERROR.statuses)]);

/**
 * A failed tool step's raw output as one plain sentence; the raw text stays as `detail`, shown only on request.
 * Only facts the output states are used: a count from a runner's own summary (or from its distinct failed-test lines), a file the output
 * names. When nothing is recognised the sentence is neutral. It never describes the whole CLI.
 */
export function plainToolFailure(output: string, command?: string): { sentence: string; detail: string } {
  const text = output.trim();
  const facts = testFacts(text);
  if (facts) {
    if (facts.count !== null && facts.count > 0) return { sentence: TOOL_FAILURE.tests(facts.count, facts.files), detail: text };
    return { sentence: TOOL_FAILURE.testsNoCount(facts.files), detail: text };
  }
  if (/^API Error/i.test(text)) {
    const mapped = describeStopError(text);
    if (STOP_WORDS.has(mapped.reason)) return { sentence: mapped.reason, detail: mapped.detail ?? text };
  }
  const frame = ownFrame(text);
  if (frame && (text.includes('\n') || /\b[A-Z][A-Za-z]*Error\b/.test(text))) return { sentence: TOOL_FAILURE.somethingIn(frame), detail: text };
  void command;
  return { sentence: TOOL_FAILURE.neutral, detail: text };
}

/** `total`: how many ran, when the runner said so. `names`: the failed tests it named, in its order. */
export interface FailedTests { failed: number; total: number | null; names: string[] }

// eslint-disable-next-line no-control-regex -- the colours a runner prints
const COLOUR = /\u001b\[[0-9;]*m/g;
/** A runner's closing line: vitest "Tests  3 failed | 1 passed (4)", jest "Tests: 2 failed, 1 passed, 3 total", pytest "3 failed, 1 passed in 0.03s". */
const SUMMARY = /^(?:Tests:?\s+(?=\d)|=*\s*(?=(?:\d+ [a-z]+, )*\d+ failed\b))(?:\d+ [a-z]+(?:\s*[,|]\s*)?)+\s*(?:\(\d+\)|in [\d.]+m?s\b.*|=*)?\s*=*$/;
const lastPart = (s: string, sep: RegExp): string => s.split(sep).at(-1)!.trim();

/** The failed tests a test run's own output states, or null when it states none. Nothing is worked out: a count or a name it did not print is left out. */
export function failedTests(output: string): FailedTests | null {
  let failed = 0;
  let total: number | null = 0;
  let stated = false;
  const names: string[] = [];
  for (const raw of output.replace(COLOUR, '').split('\n')) {
    const l = raw.trim();
    if (SUMMARY.test(l)) {
      const n = (word: string): number | null => { const m = new RegExp(`(\\d+) ${word}\\b`).exec(l); return m ? Number(m[1]) : null; };
      const bad = n('failed');
      const good = n('passed');
      failed += bad ?? 0;
      stated ||= bad !== null;
      const all = good !== null ? (bad ?? 0) + good : n('total') ?? (Number(/\((\d+)\)$/.exec(l)?.[1]) || null);
      total = total === null || all === null ? null : total + all;
      continue;
    }
    const name = /^FAIL\s+\S+\s+>\s+(.+)$/.exec(l)?.[1] ? lastPart(l, /\s>\s/)
      : /^●\s+\S/.test(l) && !/^●\s+(?:Console|Test suite failed to run|Cannot log after)/.test(l) ? lastPart(l.slice(1), /\s›\s/)
      : /^FAILED\s+\S+::/.test(l) ? lastPart(l.replace(/^FAILED\s+/, '').split(' - ')[0]!, /::/)
      : /^not ok \d+ - (.+)$/.exec(l)?.[1] ?? /^--- FAIL: (\S+)/.exec(l)?.[1];
    if (name && !names.includes(name)) names.push(name);
  }
  if (!stated) return names.length > 0 ? { failed: names.length, total: null, names } : null;
  return failed > 0 ? { failed, total, names } : null;
}
