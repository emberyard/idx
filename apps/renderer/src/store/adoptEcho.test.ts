import { beforeEach, describe, expect, it } from 'vitest';
import { acceptWindowPush, nextWindowRev, noteWindowSeq, resetWindowEcho, seenWindowSeq, shouldAdoptWindowEcho, windowRevFailed } from './adoptEcho';

beforeEach(() => resetWindowEcho());

describe('IDX-731: window-state pushes are numbered; stale echoes are ignored', () => {
  it('applies a push when nothing newer was sent', () => {
    expect(acceptWindowPush({ seq: 1, rev: 0 })).toBe(true);
    expect(seenWindowSeq()).toBe(1);
  });

  it('ignores a push made before main applied a change this window already sent (the late echo)', () => {
    const r = nextWindowRev(); // Back/Forward moved to project b and told main
    expect(acceptWindowPush({ seq: 4, rev: r - 1 })).toBe(false); // main\'s older state (project a) arrives late
    expect(seenWindowSeq()).toBe(4); // still counted as seen, so main knows
  });

  it('applies a push that already includes this window\'s latest change', () => {
    const r = nextWindowRev();
    expect(acceptWindowPush({ seq: 5, rev: r })).toBe(true);
  });

  it('ignores a duplicate or out-of-order push number', () => {
    expect(acceptWindowPush({ seq: 3, rev: 0 })).toBe(true);
    expect(acceptWindowPush({ seq: 3, rev: 0 })).toBe(false);
    expect(acceptWindowPush({ seq: 2, rev: 0 })).toBe(false);
    expect(acceptWindowPush({ seq: 4, rev: 0 })).toBe(true);
  });

  it('numbers its own changes upward, even inside one millisecond', () => {
    const a = nextWindowRev(); const b = nextWindowRev(); const c = nextWindowRev();
    expect(b).toBeGreaterThan(a); expect(c).toBeGreaterThan(b);
  });

  it('a refused change stops blocking pushes', () => {
    const r = nextWindowRev();
    windowRevFailed(r);
    expect(acceptWindowPush({ seq: 1, rev: 0 })).toBe(true);
  });

  it('a refused older change does not unblock a newer one still in flight', () => {
    const r1 = nextWindowRev(); const r2 = nextWindowRev();
    windowRevFailed(r1);
    expect(acceptWindowPush({ seq: 1, rev: r1 })).toBe(false);
    expect(r2).toBeGreaterThan(r1);
  });

  it('a push without numbers (an older main) is applied', () => {
    nextWindowRev();
    expect(acceptWindowPush({})).toBe(true);
  });

  it('remembers the start-up number', () => {
    noteWindowSeq(7);
    expect(acceptWindowPush({ seq: 7, rev: 0 })).toBe(false);
    expect(acceptWindowPush({ seq: 8, rev: 0 })).toBe(true);
  });
});

describe('IDX-576: a host window echo drops only a stale seq or rev', () => {
  it('adopts an unnumbered record, and drops one older than the change already sent', () => {
    expect(shouldAdoptWindowEcho({})).toBe(true); // IDX-86: a project moved in or out carries no numbers
    const r = nextWindowRev();
    expect(shouldAdoptWindowEcho({ seq: 2, rev: r })).toBe(true);
    expect(shouldAdoptWindowEcho({ seq: 1, rev: r - 1 })).toBe(false);
  });
});
