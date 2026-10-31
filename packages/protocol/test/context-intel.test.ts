import { describe, expect, it } from 'vitest';
import { CONTEXT_INTEL, DAY_MS } from '../src/config.js';
import { joinContextLayers, type LayerFact } from '../src/context-intel.js';

const NOW = Date.UTC(2026, 10, 1);
const day = (n: number) => NOW - n * DAY_MS;

describe('IDX-757 context layers join', () => {
  it('the newer dated claim wins, and two different claims on one ticket conflict', () => {
    const facts: LayerFact[] = [
      { source: 'memory', claim: 'Ticket IDX-9 stays open', at: day(2), ticket: 'IDX-9' },
      { source: 'git', claim: 'IDX-9: the work shipped', at: day(1), ticket: 'IDX-9' },
      { source: 'memory', claim: 'Pull request https://github.com/acme/app/pull/3', at: day(1) },
    ];
    const rows = joinContextLayers(facts, NOW);
    const git = rows.find((r) => r.source === 'git')!;
    const older = rows.find((r) => r.claim.startsWith('Ticket'))!;
    expect(git.newest).toBe(true);
    expect(older.newest).toBe(false);
    expect(git.conflict && older.conflict).toBe(true);
    expect(git.at).toBe(day(1));
    expect(rows.find((r) => r.claim.includes('pull/3'))!.conflict).toBe(false);
  });

  it('the same claim twice is not a conflict, and a row past the age limit is stale', () => {
    const facts: LayerFact[] = [
      { source: 'memory', claim: 'IDX-2 is open', at: day(1), ticket: 'IDX-2' },
      { source: 'git', claim: 'IDX-2 is open', at: day(CONTEXT_INTEL.staleDays + 1), ticket: 'IDX-2' },
      { source: 'file', claim: 'CLAUDE.md', at: null, path: 'CLAUDE.md' },
    ];
    const rows = joinContextLayers(facts, NOW);
    expect(rows.every((r) => !r.conflict)).toBe(true);
    const old = rows.find((r) => r.source === 'git')!;
    expect(old.stale).toBe(true);
    expect(old.ageMs).toBe((CONTEXT_INTEL.staleDays + 1) * DAY_MS);
    expect(rows.find((r) => r.source === 'file')!.stale).toBe(false);
    expect(CONTEXT_INTEL.staleAfterMs).toBe(CONTEXT_INTEL.staleDays * DAY_MS);
  });

  it('two files on one path with different claims conflict only when both are dated', () => {
    const rows = joinContextLayers([
      { source: 'file', claim: 'rules A', at: day(3), path: 'notes.md' },
      { source: 'memory', claim: 'rules B', at: null, path: 'notes.md' },
    ], NOW);
    expect(rows.every((r) => !r.conflict)).toBe(true);
    const both = joinContextLayers([
      { source: 'file', claim: 'rules A', at: day(3), path: 'notes.md' },
      { source: 'handoff', claim: 'rules B', at: day(1), path: 'notes.md' },
    ], NOW);
    expect(both.every((r) => r.conflict)).toBe(true);
    expect(both.find((r) => r.source === 'handoff')!.newest).toBe(true);
  });
});
