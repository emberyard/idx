import { describe, expect, it } from 'vitest';
import { CLAUDE_PARITY, SENDING } from '../src/config.js';

describe('IDX-199 SENDING copy and priorities', () => {
  it('names the three behaviours the same everywhere', () => {
    expect(SENDING.names).toEqual({ send: 'Send', sendNow: 'Send now', redirect: 'Redirect' });
    expect(SENDING.hint.claude).toContain('send now');
    expect(SENDING.hint.claude).toContain('redirect');
    expect(SENDING.hint.gemini).not.toContain('send now'); // Gemini has no mid-turn input: the hint never promises it
  });
  it('uses the SDK priorities verified against the claude binary: next folds in at the next step, now cuts the reply being written', () => {
    expect(CLAUDE_PARITY.queuedPriority).toBe('next');
    expect(CLAUDE_PARITY.sendNowPriority).toBe('now');
  });
  it('every message state is plain and distinct', () => {
    const states = Object.values(SENDING.state);
    expect(new Set(states).size).toBe(states.length);
    expect(SENDING.state.held).toMatch(/Gemini/);
    expect(SENDING.blocked.sendAnywayDetail).toMatch(/Nothing is approved/);
  });
});
