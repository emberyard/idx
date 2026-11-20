import { describe, expect, it } from 'vitest';
import { describeStopError, stopIsRetryable, STOP_ERROR } from '../src/config.js';

describe('IDX-926 describeStopError', () => {
  it('maps a Claude API status to a plain line and keeps the raw text as detail', () => {
    const raw = 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}';
    const d = describeStopError(raw);
    expect(d).toEqual({ reason: STOP_ERROR.statuses[529], status: 529, detail: raw });
  });
  it('network failures, start prefixes, empty and short texts', () => {
    expect(describeStopError('Send failed: fetch failed (ECONNRESET)').reason).toBe(STOP_ERROR.network);
    expect(describeStopError('connect ECONNREFUSED 127.0.0.1:11434').reason).toBe(STOP_ERROR.serverDown);
    expect(describeStopError('model "qwen3-coder" not found, try pulling it first').reason).toBe(STOP_ERROR.modelMissing);
    expect(describeStopError('  ')).toEqual({ reason: STOP_ERROR.fallback, detail: null, status: null });
    expect(describeStopError('Resume failed: the session file is missing')).toEqual({ reason: 'the session file is missing.', detail: null, status: null });
    const long = `Error: ${'x'.repeat(300)}\n  at y`;
    expect(describeStopError(long)).toEqual({ reason: STOP_ERROR.fallback, detail: long, status: null });
    expect(stopIsRetryable('API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}')).toBe(true);
    expect(stopIsRetryable('Send failed: fetch failed (ECONNRESET)')).toBe(true);
    expect(stopIsRetryable('Resume failed: the session file is missing')).toBe(false);
    expect(stopIsRetryable('API Error: 401 refused')).toBe(false);
  });
});
