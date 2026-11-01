import { describe, expect, it } from 'vitest';
import { ATTENTION_STATE, LIVE_STATUS, NEEDS_YOU, STOPPED_ASK } from '../src/config.js';

describe('ticket 755 one Needs you word', () => {
  it('the header word is the only name, and the old phrases are not a second name', () => {
    expect(NEEDS_YOU.label).toBe('Needs you');
    expect(ATTENTION_STATE.states.needs_you.word).toBe(NEEDS_YOU.label);
    expect(LIVE_STATUS.copy.waitingYou).toBe(NEEDS_YOU.label);
    expect(STOPPED_ASK.copy.railApproval).toBe('');
    expect(NEEDS_YOU.count(1)).toBe('1 needs you');
    expect(JSON.stringify([STOPPED_ASK.copy.railApproval, LIVE_STATUS.copy.waitingYou])).not.toMatch(/Needs your OK|Waiting for your answer|Approve/);
  });
});
