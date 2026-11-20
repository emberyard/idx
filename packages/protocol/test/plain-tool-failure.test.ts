import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE, plainToolFailure } from '../src/config.js';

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

describe('present-tense steps', () => {
  it('every past-tense step verb has a present-tense one', () => {
    for (const tool of Object.keys(PHONE_REMOTE.app.steps)) expect(PHONE_REMOTE.app.stepsNow[tool]).toBeTruthy();
  });
});
