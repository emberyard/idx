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

/**
 * TAP's own failed tests, in order. Not a test marked TODO or SKIP (TAP does not count it as a failure), and not a suite or parent test that failed
 * only because a test inside it did: TAP prints those first and further in, or in a block after "{".
 */
function tapFailures(lines: readonly string[]): string[] {
  const out: string[] = [];
  let inside: number[] = []; // how far in the failures stand that no parent has claimed yet
  for (const raw of lines) {
    const m = /^(\s*)(not )?ok\b/.exec(raw);
    if (!m) continue;
    const at = m[1]!.length;
    const parent = inside.some((x) => x > at);
    inside = inside.filter((x) => x <= at);
    if (!m[2] || /\s#\s*(?:TODO|SKIP)\b/i.test(raw)) continue;
    inside.push(at);
    if (!parent && !/\{\s*$/.test(raw)) out.push(raw.trim());
  }
  return out;
}

/** The end lines of one `node --test` or TAP run as [failed, all]: "# tests 2", "# fail 1". Null when absent, or when several runs printed them. */
function tapSummary(lines: readonly string[]): [number, number] | null {
  const of = (word: string): number[] => lines.flatMap((l) => { const m = new RegExp(`^[#\u2139]\\s+${word}\\s+(\\d+)$`).exec(l.trim()); return m ? [Number(m[1])] : []; });
  const [tests, fail] = [of('tests'), of('fail')];
  return tests.length === 1 && fail.length === 1 && fail[0]! > 0 && fail[0]! <= tests[0]! ? [fail[0]!, tests[0]!] : null;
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
  }
  // TAP "not ok 3 - name"
  for (const l of tapFailures(lines)) { sawFail = true; testLevel.add(l); }
  const tap = tapSummary(lines);
  const failing = summaries(lines).filter((x) => x.failed !== 0);
  if (!sawFail && !tap && !failing.some((x) => x.failed !== null)) return null;
  const stated = failing.every((x) => x.failed !== null) ? failing.reduce((n, x) => n + x.failed!, 0) : null;
  // Several failing summaries are several suites, or one suite run again: their sum is the count only when the failed-test lines agree with it.
  const count = failing.length > 1 ? (stated === testLevel.size ? stated : null) : failing[0]?.failed ?? tap?.[0] ?? (testLevel.size > 0 ? testLevel.size : null);
  return { count, files: unique(files) };
}

/** Colour codes a terminal program prints around its words. */
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*m/g;

export interface TestFailure {
  /** How many failed, and of how many: only from the runner's own one summary. Null = it did not say, or said it more than once. */
  failed: number | null;
  of: number | null;
  /** The first failing test the output names. */
  first: string | null;
  /** The output names more than one failing test. */
  more: boolean;
}

/** One runner's summary line as [failed, all], also of a run that passed: two summaries are two runs. A run stopped at the first failure still counts only what the line itself says. */
function summaryOf(line: string): [number, number | null] | null {
  // vitest "Tests  1 failed | 411 passed (412)"
  const vitest = /^Tests\s+(?:(\d+) failed\b|\d+ \w+).*\((\d+)\)$/.exec(line);
  if (vitest) return [Number(vitest[1] ?? 0), Number(vitest[2])];
  // jest "Tests:       1 failed, 411 passed, 412 total"
  const jest = /^Tests:\s+(?:(\d+) failed\b)?.*?\b(\d+) total$/.exec(line);
  if (jest) return [Number(jest[1] ?? 0), Number(jest[2])];
  // pytest "=== 1 failed, 411 passed in 3.20s ===", cargo "test result: FAILED. 411 passed; 1 failed; 0 ignored; …"
  if (/^=*\s*(?:\d+ \w+, )*\d+ (?:failed|passed|skipped|errors?)\b.*\bin [\d.]+s\b/.test(line) || /^test result: (?:FAILED|ok)\./.test(line)) {
    const n = (word: string): number => Number(new RegExp(`(\\d+) ${word}\\b`).exec(line)?.[1] ?? 0);
    const failed = n('failed');
    // A line that also counts errors does not say how many tests there were.
    return [failed, /\berrors?\b/.test(line) ? null : failed + n('passed') + n('skipped') + n('ignored') + n('xfailed') + n('xpassed')];
  }
  return null;
}

/** The failing test a line names, whole, in the words of its runner. */
function failingName(line: string): string | null {
  const m = /^FAIL\s+(?:\|[^|]*\|\s*)?\S+\s+>\s+(.+)$/.exec(line) // vitest "FAIL  a.test.ts > suite > name"
    ?? /^\u25cf\s+(.+\s\u203a\s.+)$/.exec(line) // jest "● suite › name"
    ?? /^FAILED\s+\S+?::([^\s[]+(?:\[.*?\])?)(?:\s+-\s.*)?$/.exec(line) // pytest "FAILED test_a.py::test_x[a - b] - why"
    ?? /^not ok \d+\s+-?\s*(.+?)(?:\s#\s*time=.*)?$/.exec(line) // TAP
    ?? /^--- FAIL: (\S+)/.exec(line) // go
    ?? /^test (\S+) \.\.\. FAILED$/.exec(line); // cargo
  return m ? m[1]!.trim() || null : null;
}

/** "suite > name" as the name alone, only where the runner also lists that name by itself ("\u00d7 name 9ms"): a name can hold a " > " of its own. */
function shortName(name: string, listed: readonly string[]): string {
  return listed.filter((x) => name.endsWith(` > ${x}`) || name.endsWith(` \u203a ${x}`)).sort((a, b) => b.length - a.length)[0] ?? name;
}

/** ticket 2047: what a failed test run says about itself: how many failed, of how many, and the first one's name. Null = nothing it states. Never guessed. */
export function testFailureOf(output: string): TestFailure | null {
  const raw = output.replace(ANSI, '').split('\n');
  const lines = raw.map((l) => l.trim());
  const tap = tapSummary(raw);
  const sums = [...lines.map(summaryOf).filter((x) => x !== null), ...(tap ? [tap] : [])];
  const tapNames = new Set(tapFailures(raw));
  const found = unique(lines.filter((l) => !l.startsWith('not ok') || tapNames.has(l)).map(failingName).filter((x) => x !== null));
  // go names the parent test too: "TestStore" beside "TestStore/keeps_old_key".
  const names = found.filter((n) => !found.some((o) => o.startsWith(`${n}/`)));
  // A TAP run that passed is a second run too.
  const tapRuns = lines.filter((l) => /^[#\u2139]\s+tests\s+\d+$/.test(l)).length;
  const one = sums.length === 1 && sums[0]![0] > 0 && tapRuns === (tap ? 1 : 0) ? sums[0]! : null;
  const listed = lines.map((l) => /^[\u00d7\u2715]\s+(.+?)(?:\s+\(?\d+\s?ms\)?)?$/.exec(l)?.[1]).filter((x) => x !== undefined);
  if (!one && names.length === 0) return null;
  return { failed: one?.[0] ?? null, of: one?.[1] ?? null, first: names[0] === undefined ? null : shortName(names[0], listed), more: (one?.[0] ?? names.length) > 1 };
}

const ERROR_WORDS = /\b(?:error|fatal|panic|exception|denied|refused|failed|failure|cannot|can't|could not|unable|invalid|unknown|unrecognized|unexpected|missing|not found|no such|not (?:installed|supported|allowed))\b/i;
/** A line that calls itself an error: "Error: …", "fatal: …", "[ERROR] …", "level=error …". */
const SAYS_ERROR = /^\W*(?:[\w.]*error|[\w.]*exception|fatal|panic)\b|\b(?:error|fatal|panic)(?:\]|:)|=(?:error|fatal|panic)\b/i;
/** A line that calls itself a warning, or says it went on anyway: never why the agent stopped. */
const WENT_ON = /warn(?:ing)?\b|\bignor(?:ed|ing)\b|\busing (?:the )?defaults?\b|\bfalling back\b|\bretrying\b/i;
/** A line that says only that it ended, a stack frame, or data (an object, a list; not a "[ERROR]" tag or a time in brackets). */
const NOT_THE_REASON = /\bexited with\b|\bexit code\b|\b(?:0|no) errors?\b|^at\s|^\{|^\[\s*(?:$|[[{"'\]])|^"[^"]+"\s*:/i;

/**
 * ticket 2047: the line of a stopped agent's own output that says why, as it wrote it: the first that calls itself an error, else the first that reads
 * like one. Null when none does: nothing is picked for it.
 */
export function firstErrorLine(output: string): string | null {
  // The app's own words in front ("Start failed: Claude failed to start: ") are not the agent's.
  const text = output.replace(ANSI, '').replace(/^\s*(?:(?:Start|Resume|Send) failed|[\w ]{1,30} failed to start):\s*/i, '').replace(/^[\w ]{1,30} failed to start:\s*/i, '');
  const own = /\bstderr:\s*([\s\S]*)$/i.exec(text)?.[1] ?? text;
  const lines = own.split('\n').map((l) => l.trim()).filter((l) => l !== '' && !NOT_THE_REASON.test(l) && (/^\W*(?:error|fatal|panic)\b/i.test(l) || !WENT_ON.test(l)));
  return lines.find((l) => SAYS_ERROR.test(l)) ?? lines.find((l) => ERROR_WORDS.test(l)) ?? null;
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
  const facts = testFacts(output); // untrimmed: how far in the first line stands says whose test it is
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
