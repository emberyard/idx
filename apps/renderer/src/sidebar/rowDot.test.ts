import { describe, expect, it } from 'vitest';
import { rowDot, type RowDotFacts } from './rowDot';

const facts = (o: Partial<RowDotFacts> = {}): RowDotFacts => ({
  status: 'idle', attn: { state: 'quiet', reason: null }, riskGlyph: null, unread: false, startFailed: false, limitTip: undefined, failedLabel: 'Did not start', ...o,
});

describe('ticket 887: the dot of a chat row', () => {
  it('an idle chat keeps the calm idle dot', () => {
    expect(rowDot(facts())).toMatchObject({ kind: 'idle', blocker: false });
  });
  it('a working chat is the still loader, not a blocker', () => {
    expect(rowDot(facts({ status: 'working', attn: { state: 'running', reason: null } }))).toMatchObject({ kind: 'running', blocker: false });
  });
  it('an approval waiting shows the approval shape, or the risk shape when known', () => {
    const attn = { state: 'needs_you', reason: 'approve' } as const;
    expect(rowDot(facts({ status: 'needs_you', attn }))).toMatchObject({ kind: 'approval', blocker: true });
    expect(rowDot(facts({ status: 'needs_you', attn, riskGlyph: 'approval-serious' }))).toMatchObject({ kind: 'approval-serious', blocker: true });
  });
  it('a question waiting shows the question square', () => {
    expect(rowDot(facts({ status: 'needs_you', attn: { state: 'needs_you', reason: 'answer' } }))).toMatchObject({ kind: 'answer', blocker: true });
  });
  it('IDX-755: a needs_you status with nothing to act on (not in the Needs you list) is a calm row, never amber and never called Needs you', () => {
    const d = rowDot(facts({ status: 'needs_you' }));
    expect(d).toMatchObject({ kind: 'idle', blocker: false });
    expect(d.label).not.toBe('Needs you');
  });
  it('an error waiting in the Needs you list is the cross and a blocker', () => {
    expect(rowDot(facts({ status: 'error', attn: { state: 'needs_you', reason: 'error' } }))).toMatchObject({ kind: 'error', blocker: true });
  });
  it('IDX-755: an error already dismissed keeps the cross (how it ended) but is not a blocker', () => {
    expect(rowDot(facts({ status: 'error' }))).toMatchObject({ kind: 'error', blocker: false });
  });
  it('an overloaded host error is an ink ring named Stopped, not a red failure', () => {
    const d = rowDot(facts({ status: 'error', lastError: 'API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}' }));
    expect(d).toMatchObject({ kind: 'idle', hollow: true, blocker: false, label: 'Stopped' });
  });
  it('a failed start is the cross, with its own words', () => {
    expect(rowDot(facts({ startFailed: true }))).toMatchObject({ kind: 'error', label: 'Did not start', blocker: true });
  });
  it('IDX-1183 (R3-25): an account at its limit does not paint a dot on the row (the footer and the header say it once)', () => {
    expect(rowDot(facts({ limitTip: 'Limit reached' })).kind).toBe('idle');
    expect(rowDot(facts({ limitTip: 'Limit reached', status: 'working', attn: { state: 'running', reason: null } }))).toMatchObject({ kind: 'running', blocker: false });
  });
  it('a new reply is the ink dot, never a blocker', () => {
    expect(rowDot(facts({ unread: true, attn: { state: 'new_reply', reason: null } }))).toMatchObject({ kind: 'unread', blocker: false });
  });
  it('no blocker ever maps to the idle kind', () => {
    const cases: Partial<RowDotFacts>[] = [{ status: 'error', attn: { state: 'needs_you', reason: 'error' } }, { startFailed: true }, { attn: { state: 'needs_you', reason: 'stuck' } }];
    for (const c of cases) expect(rowDot(facts(c)).kind).not.toBe('idle');
  });
  it('IDX-1328: a chat stopped at a usage limit wears the amber limit mark and says Limit reached, never the red Failed cross', () => {
    const lastError = "You've hit your weekly limit · resets 3:30pm (Asia/Calcutta).";
    expect(rowDot(facts({ status: 'error', lastError, attn: { state: 'needs_you', reason: 'error' } as RowDotFacts['attn'] }))).toEqual({ kind: 'limit', label: 'Limit reached', blocker: true });
    expect(rowDot(facts({ status: 'error', lastError }))).toEqual({ kind: 'limit', label: 'Limit reached', blocker: false });
    // any other error keeps its failed shape
    expect(rowDot(facts({ status: 'error', lastError: 'The agent stopped before it answered.' })).kind).not.toBe('limit');
  });
});
