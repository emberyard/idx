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
    ?? /^not ok \d+\s+-?\s*(?!.*\s#\s*(?:todo|skip)\b)(.+)$/i.exec(line) // TAP; one marked TODO or SKIP is no failure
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
  const lines = output.replace(ANSI, '').split('\n').map((l) => l.trim());
  const sums = lines.map(summaryOf).filter((x) => x !== null);
  const names = unique(lines.map(failingName).filter((x) => x !== null));
  const one = sums.length === 1 && sums[0]![0] > 0 ? sums[0]! : null;
  if (!one && names.length === 0) return null;
  const listed = lines.map((l) => /^[\u00d7\u2715]\s+(.+?)(?:\s+\(?\d+\s?ms\)?)?$/.exec(l)?.[1]).filter((x) => x !== undefined);
  return { failed: one?.[0] ?? null, of: one?.[1] ?? null, first: names[0] === undefined ? null : shortName(names[0], listed), more: (one?.[0] ?? names.length) > 1 };
}

const ERROR_WORDS = /\b(?:error|fatal|panic|exception|denied|refused|failed|failure|cannot|can't|could not|unable|invalid|unknown|unrecognized|unexpected|missing|not found|no such|not (?:installed|supported|allowed))\b/i;
/** A line that says only that it ended, a stack frame, or data. */
const NOT_THE_REASON = /\bexited with\b|\bexit code\b|^at\s|^[{[]/i;

/** ticket 2047: the first line of a stopped agent's own output that says an error, as it wrote it. Null when none does: nothing is picked for it. */
export function firstErrorLine(output: string): string | null {
  // The app's own words in front ("Start failed: Claude failed to start: ") are not the agent's.
  const text = output.replace(ANSI, '').replace(/^\s*(?:(?:Start|Resume|Send) failed|[\w ]{1,30} failed to start):\s*/i, '').replace(/^[\w ]{1,30} failed to start:\s*/i, '');
  const own = /\bstderr:\s*([\s\S]*)$/i.exec(text)?.[1] ?? text;
  return own.split('\n').map((l) => l.trim()).find((l) => l !== '' && !NOT_THE_REASON.test(l) && ERROR_WORDS.test(l)) ?? null;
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
