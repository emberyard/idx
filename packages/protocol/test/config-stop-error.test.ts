import { describe, expect, it } from 'vitest';
import { describeStopError, echoesStopError, stopIsRetryable, STOP_ERROR } from '../src/config.js';
import { plainToolFailure } from '../src/tool-failure.js';

describe('IDX-926 describeStopError', () => {
  it('maps a Claude API status to a plain line and keeps the raw text as detail', () => {
    const raw = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}';
    const d = describeStopError(raw);
    expect(d).toEqual({ reason: STOP_ERROR.statuses[529], status: 529, detail: raw, command: null });
  });
  it('network failures, start prefixes, empty and short texts', () => {
    expect(describeStopError('Send failed: fetch failed (ECONNRESET)').reason).toBe(STOP_ERROR.network);
    expect(describeStopError('connect ECONNREFUSED 127.0.0.1:11434').reason).toBe(STOP_ERROR.serverDown);
    const missing = describeStopError('model "qwen3-coder" not found, try pulling it first');
    expect(missing.reason).toBe(STOP_ERROR.modelMissingFor('qwen3-coder'));
    expect(missing.command).toBe(STOP_ERROR.modelPull('qwen3-coder'));
    expect(describeStopError('  ')).toEqual({ reason: STOP_ERROR.fallback, detail: null, status: null, command: null });
    expect(describeStopError('Resume failed: the session file is missing')).toEqual({ reason: 'the session file is missing.', detail: null, status: null, command: null });
    const long = `Error: ${'x'.repeat(300)}\n  at y`;
    expect(describeStopError(long)).toEqual({ reason: STOP_ERROR.fallback, detail: long, status: null, command: null });
    expect(stopIsRetryable('API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}')).toBe(true);
    expect(stopIsRetryable('Send failed: fetch failed (ECONNRESET)')).toBe(true);
    expect(stopIsRetryable('Resume failed: the session file is missing')).toBe(false);
    expect(stopIsRetryable('API Error: 401 refused')).toBe(false);
  });
  it('a stack trace is one sentence; the trace stays as detail (the runner cases are in plain-tool-failure.test.ts)', () => {
    const raw = 'TypeError: Cannot read properties of undefined (reading token)\n at gateway.ts:120';
    // No runner summary, so no count and no claim that tests failed: the file the output names, and the raw text kept.
    expect(plainToolFailure(raw, 'pnpm -r test')).toEqual({ sentence: 'Something failed in gateway.ts.', detail: raw });
    expect(plainToolFailure(raw, 'pnpm -r test').sentence).not.toMatch(/Try again/);
  });
  it('a status sentence never repeats the Retry button (N73-01)', () => {
    for (const sentence of Object.values(STOP_ERROR.statuses)) expect(sentence).not.toMatch(/try again/i);
    expect(describeStopError('API Error: 529 overloaded').reason).toBe('The model service is overloaded.');
  });
  it('a reply is hidden only when it equals the mapped reason', () => {
    const raw = 'API Error: 529 The service was busy. Send a message to start it again.';
    expect(echoesStopError('The service was busy.', raw)).toBe(false);
    expect(echoesStopError('Error', raw)).toBe(false);
    expect(echoesStopError('busy', raw)).toBe(false);
    expect(echoesStopError(describeStopError(raw).reason, raw)).toBe(true);
    expect(echoesStopError('I changed the tests.', raw)).toBe(false);
  });
});
