import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE, TOOL_FAILURE } from '../src/config.js';
import { plainToolFailure } from '../src/tool-failure.js';

/** Output captured from the real runners (jest 30, vitest 5, pytest 9) on a scratch project. */
const fx = (name: string): string => readFileSync(new URL(`./fixtures/tool-failure/${name}.txt`, import.meta.url), 'utf8');

describe('plainToolFailure', () => {
  it('names the failing test file and the count of failed tests', () => {
    const log = ['ok 1 test', 'FAIL gateway.test.ts > pairs 25: expected token', 'FAIL gateway.test.ts > pairs 26: expected token'].join('\n');
    const r = plainToolFailure(log, 'pnpm -r test --reporter=verbose');
    expect(r.sentence).toBe('2 tests failed in gateway.test.ts.');
    expect(r.detail).toContain('FAIL gateway.test.ts');
  });

  it('says one test, not "1 tests"', () => {
    expect(plainToolFailure('FAIL a.test.ts > x', 'vitest run').sentence).toBe('1 test failed in a.test.ts.');
  });

  it('falls back to the stop-error words for an API failure', () => {
    expect(plainToolFailure('API Error: 529 overloaded').sentence).toBe('The model service is overloaded. Try again in a moment.');
  });
});

describe('plainToolFailure on real runner output', () => {
  it('jest: one failing file, the count comes from the Tests summary', () => {
    expect(plainToolFailure(fx('jest'), 'npx jest').sentence).toBe('2 tests failed in a.test.js.');
  });
  it('jest: two failing files give the summary count and "2 files", never one file name', () => {
    expect(plainToolFailure(fx('jest-multi'), 'npx jest').sentence).toBe('3 tests failed in 2 files.');
  });
  it('vitest: three failures in two files, repeated FAIL lines counted once, count from the summary', () => {
    expect(plainToolFailure(fx('vitest'), 'pnpm -r test').sentence).toBe('3 tests failed in 2 files.');
  });
  it('pytest: three failures in two files', () => {
    expect(plainToolFailure(fx('pytest'), 'pytest -rf').sentence).toBe('3 tests failed in 2 files.');
  });
  it('pytest with one failing file names it', () => {
    const out = ['FAILED test_a.py::test_x - assert 1 == 2', 'FAILED test_a.py::test_y - assert 2 == 3', '========= 2 failed, 1 passed in 0.03s ========='].join('\n');
    expect(plainToolFailure(out).sentence).toBe('2 tests failed in test_a.py.');
  });
  it('a count mixed with errors is not stated', () => {
    const out = ['FAILED test_a.py::test_x - assert 1 == 2', '===== 1 failed, 2 errors in 0.40s ====='].join('\n');
    expect(plainToolFailure(out).sentence).toBe('1 test failed in test_a.py.');
  });
  it('never claims a count the output does not give', () => {
    expect(plainToolFailure('FAIL ./a.test.js\n  \u25cf one\n').sentence).toBe('Tests failed in a.test.js.');
  });
  it.each([
    ['npm', 'npm ERR! Missing script: "test"'],
    ['eslint', '/work/src/a.ts\n  3:5  error  Unexpected any  @typescript-eslint/no-explicit-any\n\n\u2716 1 problem (1 error, 0 warnings)'],
    ['tsc', "src/a.ts(3,5): error TS2322: Type 'string' is not assignable to type 'number'."],
    ['a one-line shell error', 'zsh: command not found: pnpm'],
  ])('%s: a neutral step sentence, never the CLI "stopped" line or raw text', (_name, out) => {
    const s = plainToolFailure(out, 'run').sentence;
    expect(s).toBe(TOOL_FAILURE.neutral);
    expect(s).not.toMatch(/CLI stopped|npm ERR/i);
  });
  it('go: names the file the output points at, states no count', () => {
    expect(plainToolFailure('--- FAIL: TestX (0.00s)\n    x_test.go:9: nope\nFAIL\nFAIL\texample.com/x\t0.004s').sentence).toBe('Something failed in x_test.go.');
  });
  it('a network word inside a test log is not called a model-service failure', () => {
    expect(plainToolFailure('Error: connect ECONNREFUSED 127.0.0.1:5432\n    at x').sentence).toBe(TOOL_FAILURE.neutral);
  });
  it('a stack frame inside node_modules is not named', () => {
    expect(plainToolFailure('TypeError: x is not a function\n    at run (node_modules/lib/a.js:3:1)').sentence).toBe(TOOL_FAILURE.neutral);
  });
  it('a project frame is named', () => {
    expect(plainToolFailure('TypeError: x is not a function\n    at run (src/gateway.ts:42:7)').sentence).toBe('Something failed in gateway.ts.');
  });
});

describe('present-tense steps', () => {
  it('every past-tense step verb has a present-tense one', () => {
    for (const tool of Object.keys(PHONE_REMOTE.app.steps)) expect(PHONE_REMOTE.app.stepsNow[tool]).toBeTruthy();
  });
});
