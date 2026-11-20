import { describe, expect, it } from 'vitest';
import { approvalForCommand, judgeBash } from '../src/approvals.js';
import { CORPUS } from './riskCorpus.js';

const ctx = { cwd: '/home/user/code/app', home: '/home/user' };
const RANK = { safe: 0, caution: 1, serious: 2 } as const;

// ticket 1259 (risk sanity): if ordinary test runs were High, people would learn to approve blindly. Each line is a real command with the level it must show.
describe('risk corpus: what a coding agent really runs', () => {
  it('is big enough to mean something and covers every level', () => {
    expect(CORPUS.length).toBeGreaterThanOrEqual(150);
    for (const l of ['safe', 'caution', 'serious'] as const) expect(CORPUS.filter(([, w]) => w === l).length).toBeGreaterThan(25);
  });
  it.each(CORPUS)('%s → %s', (command, want) => {
    expect(approvalForCommand(command, ctx).level).toBe(want);
  });
  it.each(CORPUS)('the card never shows less than the shared judge: %s', (command) => {
    expect(RANK[approvalForCommand(command, ctx).level]).toBeGreaterThanOrEqual(RANK[judgeBash(command, ctx).level]);
  });
});
