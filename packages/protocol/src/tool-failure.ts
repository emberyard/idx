import { describeStopError, STOP_ERROR, TOOL_FAILURE } from './config.js';

/** Source files named in a test runner's FAIL lines or a stack frame. */
const FILE_TOKEN = /^[\w@./\\-]*[\w-]\.(?:test|spec)?\.?(?:[cm]?[jt]sx?|py|go|rs|java|kt|rb|php|swift|cs)$/;
const FRAME = /([\w.-]+\.(?:ts|tsx|js|jsx|mjs|py|go|rs)):(\d+)/g;

const base = (path: string): string => path.split(/[\\/]/).pop() ?? path;
const unique = <T,>(xs: readonly T[]): T[] => [...new Set(xs)];

interface Facts { count: number | null; files: string[] }

const COUNTED = /(\d+) (?:failed|passed|skipped|xfailed|xpassed)\b/g;

/**
 * Every summary line the runners printed: jest and vitest "Tests: N failed | M passed (T)", pytest "N failed, M passed in 0.4s". `failed` is null when the
 * line is mixed with errors; `total` is what the line counts in all (its own total, else the sum of its counts), null when it gives none.
 */
function summaries(lines: readonly string[]): { failed: number | null; total: number | null }[] {
  return lines.flatMap((raw) => {
    const l = raw.trim();
    const pytest = /^=*\s*\d+ \w+(?:, \d+ \w+)* in [\d.]+s\b/.test(l) && /\d (?:failed|passed|skipped|errors?)\b/.test(l);
    if (!pytest && !/^Tests:?\s+\d+ \w+/.test(l)) return [];
    const said = /\((\d+)\)\s*$/.exec(l) ?? /\b(\d+) total\b/.exec(l);
    const counts = [...l.matchAll(COUNTED)].map((m) => Number(m[1]));
    return [{
      failed: pytest && /\berrors?\b/.test(l) ? null : Number(/\b(\d+) failed\b/.exec(l)?.[1] ?? 0),
      total: said ? Number(said[1]) : counts.length > 1 ? counts.reduce((x, y) => x + y, 0) : null,
    }];
  });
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
  const failing = summaries(lines).filter((x) => x.failed !== 0);
  if (!sawFail && !failing.some((x) => x.failed !== null)) return null;
  const stated = failing.every((x) => x.failed !== null) ? failing.reduce((n, x) => n + x.failed!, 0) : null;
  // Several failing summaries are several suites, or one suite run again: their sum is the count only when the failed-test lines agree with it.
  const count = failing.length > 1 ? (stated === testLevel.size ? stated : null) : failing[0]?.failed ?? (testLevel.size > 0 ? testLevel.size : null);
  return { count, files: unique(files) };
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

/** The name of the first failed test in these lines, without its suites; null when none is named. */
function failedName(lines: readonly string[]): string | null {
  for (const raw of lines) {
    const l = raw.trim();
    const m = /^FAIL\s+(?:\|[^|]*\|\s*)?\S+\s*[>\u203a]\s*(.+)$/.exec(l) ?? /^\u25cf\s+(.*\u203a.+)$/.exec(l) ?? /^FAILED\s+\S+?::(.+?)(?: - .*)?$/.exec(l) ?? /^not ok \d+ (?:- )?(.+)$/.exec(l);
    if (m) return m[1]!.split(/\s[>\u203a]\s|::/).pop()!.trim() || null;
  }
  return null;
}

/**
 * Ticket 2050: a failed test run for its one line ("Tests failed: 1 of 412, crops to a face", `TOOL_FAILURE.testsLine`). Only what the output states:
 * null without a count, `total` when the only summary gives it, `test` when one failed and is named, `file` when they are all in one.
 */
export function testsFailed(output: string): { failed: number; total: number | null; test: string | null; file: string | null } | null {
  const facts = testFacts(output.trim());
  if (!facts?.count) return null;
  const lines = output.split('\n');
  const said = summaries(lines);
  const total = said.length === 1 ? said[0]!.total : null;
  return { failed: facts.count, total: total !== null && total >= facts.count ? total : null, test: facts.count === 1 ? failedName(lines) : null, file: facts.files.length === 1 ? facts.files[0]! : null };
}
