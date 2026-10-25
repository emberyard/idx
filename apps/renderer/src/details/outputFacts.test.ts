import { describe, expect, it } from 'vitest';
import type { ToolCall } from '../chat/timeline';
import { firstFailingLine, foldFrames, isLongOutput, numberLines, outputFacts, saveName, selectLines } from './outputFacts';

const call = (name: string, output: string | null, over: Partial<ToolCall> = {}): ToolCall => ({ id: 't1', name, input: {}, output, isError: false, ...over });
const lines = (n: number, f: (i: number) => string) => Array.from({ length: n }, (_, i) => f(i)).join('\n');

describe('ticket 261: output facts', () => {
  it('finds the first line that says something failed, and nothing in a clean log', () => {
    expect(firstFailingLine('ok 1\nok 2\n  FAIL src/sync.test.ts > retries\nAssertionError: expected 3')).toBe('FAIL src/sync.test.ts > retries');
    expect(firstFailingLine('Compiled in 3s\n12 passed')).toBeNull();
    expect(firstFailingLine(null)).toBeNull();
    expect(firstFailingLine(`error: ${'x'.repeat(400)}`)!.length).toBeLessThanOrEqual(140);
  });
  it('a stack frame is never "the failing line"', () => {
    expect(firstFailingLine('    at Object.<anonymous> (/a/b.js:1:1)\nTypeError: x is not a function')).toBe('TypeError: x is not a function');
  });
  it('a Bash result reports its exit code and line count without the exit-code line', () => {
    const f = outputFacts(call('Bash', `Exit code 1\n${lines(183, (i) => (i === 40 ? 'FAIL src/a.test.ts' : `line ${i}`))}`, { isError: true }));
    expect(f).toMatchObject({ lines: 183, exit: 1, failing: 'FAIL src/a.test.ts', failed: true });
    expect(outputFacts(call('Bash', lines(3, (i) => `l${i}`)))).toMatchObject({ lines: 3, exit: 0, failing: null, failed: false });
    expect(outputFacts(call('Grep', null))).toMatchObject({ lines: 0 });
  });
  it('only an output past the inline preview (12 lines or 2,000 characters) is long', () => {
    expect(isLongOutput(call('Bash', lines(12, (i) => `l${i}`)))).toBe(false);
    expect(isLongOutput(call('Bash', lines(13, (i) => `l${i}`)))).toBe(true);
    expect(isLongOutput(call('Read', 'x'.repeat(2001)))).toBe(true);
    expect(isLongOutput(call('Read', '   '))).toBe(false);
  });
  it('numbers lines from 1, folds repeated lines like the thread, and never reads past the viewer cap', () => {
    const n = numberLines('a\nb\nc\n');
    expect(n.lines.map((l) => `${l.no}:${l.text}`)).toEqual(['1:a', '2:b', '3:c']);
    const big = numberLines('x'.repeat(2_100_000));
    expect(big.omittedChars).toBe(100_000);
  });
  it('search keeps matching lines (any case); errors only keeps failing lines with the frames right under them', () => {
    const { lines: ls } = numberLines('start\nError: boom\n    at a (x.js:1:1)\n    at b (x.js:2:2)\nnext\nall fine\nfailed again');
    expect(selectLines(ls, 'FINE', false).map((l) => l.no)).toEqual([6]);
    expect(selectLines(ls, '', true).map((l) => l.no)).toEqual([2, 3, 4, 7]);
    expect(selectLines(ls, 'at', true).map((l) => l.no)).toEqual([3, 4]);
    expect(selectLines(ls, '  ', false)).toHaveLength(ls.length);
  });
  it('folds four or more stack frames in a row into one row, and leaves a short run alone', () => {
    const { lines: ls } = numberLines(['Error: x', '    at a (x.js:1:1)', '    at b (x.js:2:2)', '    at c (x.js:3:3)', '    at d (x.js:4:4)', 'tail', '    at e (y.js:1:1)', 'end'].join('\n'));
    const rows = foldFrames(ls);
    expect(rows.map((r) => (r.kind === 'frames' ? `frames:${r.lines.length}` : r.line.text))).toEqual(['Error: x', 'frames:4', 'tail', '    at e (y.js:1:1)', 'end']);
  });
  it('names the saved file from the tool and what it did', () => {
    expect(saveName(call('Bash', 'x', { input: { command: 'pnpm test --filter api\nmore' } }))).toBe('bash-pnpm-test-filter-api.txt');
    expect(saveName(call('WebFetch', 'x', { input: {} }))).toBe('webfetch-WebFetch.txt');
  });
});

describe('IDX-405: the failing line is the real error, not "Exit code 1"', () => {
  const bash = (out: string) => outputFacts(call('Bash', out, { isError: true }));
  it('tsc: the compiler message, not the exit line or npm wrapper', () => {
    const out = ['Exit code 2', '> app@1.0.0 build', '> tsc -p .', "src/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.", 'Found 1 error in src/a.ts:3', 'npm error code ELIFECYCLE', 'npm error command failed'].join('\n');
    expect(bash(out).failing).toBe("src/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'.");
  });
  it('pytest: the assertion, not the FAILURES banner or the tally', () => {
    const out = ['Exit code 1', '=================== FAILURES ===================', '_________________ test_add _________________', '    def test_add():', '>       assert add(1, 2) == 4', 'E       assert 3 == 4', '=========== 1 failed, 2 passed in 0.12s ============'].join('\n');
    expect(bash(out).failing).toBe('E assert 3 == 4');
  });
  it('npm: the script error above the wrapper lines (old and new npm)', () => {
    const old = ['Exit code 1', 'sh: 1: vitest: not found', 'npm ERR! code ELIFECYCLE', 'npm ERR! errno 127', 'npm ERR! Exit status 127'].join('\n');
    expect(bash(old).failing).toBe('sh: 1: vitest: not found');
    const neo = ['Exit code 1', 'npm error code E404', 'npm error 404 Not Found - GET https://registry.npmjs.org/nope', 'npm error A complete log of this run can be found in: /x/_logs/1.log'].join('\n');
    expect(bash(neo).failing).toBe('npm error 404 Not Found - GET https://registry.npmjs.org/nope');
  });
  it('git: the fatal / error line', () => {
    expect(bash('Exit code 128\nfatal: not a git repository (or any of the parent directories): .git').failing).toBe('fatal: not a git repository (or any of the parent directories): .git');
    expect(bash("Exit code 1\nerror: failed to push some refs to 'origin'\nhint: Updates were rejected").failing).toBe("error: failed to push some refs to 'origin'");
  });
  it('a bare exit-code line is still quoted when nothing else says why', () => {
    expect(bash('Exit code 1\n').failing).toBe('Exit code 1');
    expect(firstFailingLine('npm ERR! Exit status 1')).toBe('npm ERR! Exit status 1');
  });
});
