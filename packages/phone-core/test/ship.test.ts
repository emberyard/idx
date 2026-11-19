import { describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import { REVIEW } from '@idx/protocol/config-review';
import type { PrCheck, PrInfo } from '@idx/protocol/schemas';
import { PHONE_NEVER_CALLS, agentNoteOf, approvalHeading, asSentence, fromTheMac, keepCommandTokens, phoneCard, phoneShip, reviewCommentsOf, sendFailureAsk, shownChatTitle, thirdSendAsk } from '../src/ship.ts';

const pr = (over: Partial<PrInfo> = {}): PrInfo => ({ number: 894, state: 'OPEN', checks: 'none', draft: false, url: 'https://github.com/o/r/pull/894', ...over });
const chk = (name: string, bucket: PrCheck['bucket']): PrCheck => ({ name, workflow: 'CI', state: bucket.toUpperCase(), bucket, link: '', startedAt: null, completedAt: null });

describe('phoneShip: the ship row and the chip, in the spec words', () => {
  it('running: "Checks running 3 of 9" with a pending glyph and no action', () => {
    const checks = [...Array.from({ length: 3 }, (_, i) => chk(`ok${i}`, 'pass')), ...Array.from({ length: 6 }, (_, i) => chk(`p${i}`, 'pending'))];
    const s = phoneShip(pr({ checks: 'pending' }), checks);
    expect(s).toMatchObject({ kind: 'pending', glyph: 'pending', text: 'PR #894 · Checks running 3 of 9', short: 'Checks running', hover: 'Checks running 3 of 9', canSendFailure: false });
  });
  it('passing: a check glyph and "Checks passed"', () => {
    expect(phoneShip(pr({ checks: 'passing' }), [chk('a', 'pass')])).toMatchObject({ kind: 'passing', glyph: 'pass', text: 'PR #894 · Checks passed', short: 'Checks passed', canSendFailure: false });
  });
  it('failing: names the failing checks, a cross glyph, and offers Send failure', () => {
    const s = phoneShip(pr({ checks: 'failing' }), [chk('build', 'fail'), chk('lint', 'fail'), chk('test', 'pass')]);
    expect(s).toMatchObject({ kind: 'failing', glyph: 'fail', text: 'PR #894 · 2 checks failing: build, lint', hover: '2 checks failing', short: 'Checks failing', canSendFailure: true });
  });
  it('a failing check while others still run is running, not failing', () => {
    expect(phoneShip(pr({ checks: 'pending' }), [chk('build', 'fail'), chk('test', 'pending')]).kind).toBe('pending');
  });
  it('merged and closed have no glyph, no action and no "from the Mac" line', () => {
    for (const [state, text] of [['MERGED', 'PR #894 merged'], ['CLOSED', 'PR #894 closed']] as const) {
      const s = phoneShip(pr({ state }), []);
      expect(s).toMatchObject({ text, glyph: null, canSendFailure: false });
      expect(fromTheMac(s)).toBeNull();
    }
    expect(fromTheMac(phoneShip(pr(), []))).toBe('Commit and push from the Mac');
    expect(fromTheMac(null)).toBe('Commit and push from the Mac');
  });
});

describe('phoneCard: read only', () => {
  const files = (n: number) => ({ files: { count: n, add: 120, del: 14, list: Array.from({ length: Math.min(n, 20) }, (_, i) => ({ path: `src/lib/f${i}.ts`, add: 2, del: 1 })), diff: true } });
  it('no files, no card', () => expect(phoneCard(files(0))).toBeNull());
  it('head words and counts from the shared copy; a long list folds into "n more"', () => {
    const c = phoneCard(files(8))!;
    expect(c.head).toBe('8 files changed');
    expect(c.files).toHaveLength(PHONE_REMOTE.v2.result.filesShown);
    expect(c.more).toBe(8 - PHONE_REMOTE.v2.result.filesShown);
    expect(c.files[0]).toMatchObject({ dir: 'src/lib/', name: 'f0.ts' });
    expect(c.large).toBe(false);
  });
  it('is a Large change above the shared limits', () => expect(phoneCard(files(REVIEW.largeFiles + 1))!.large).toBe(true));
});

describe('Send failure to agent: the 3rd send asks, by the shared rule', () => {
  it('sends 1 and 2 are Low and do not ask; 3 and later are Medium and ask', () => {
    expect(sendFailureAsk(1)).toMatchObject({ risk: 'low', asks: false });
    expect(sendFailureAsk(2)).toMatchObject({ risk: 'low', asks: false });
    expect(sendFailureAsk(3)).toMatchObject({ risk: 'medium', asks: true, word: 'Medium risk' });
    expect(sendFailureAsk(7).asks).toBe(true);
  });
  it('reads the number out of the host refusal, and nothing else', () => {
    expect(thirdSendAsk(REVIEW.copy.thirdSend(3))).toBe(3);
    expect(thirdSendAsk('The agent has tried 12 times on this PR. Send again?')).toBe(12);
    expect(thirdSendAsk('No checks are failing.')).toBeNull();
  });
});

describe('what stays on the Mac', () => {
  it('no commit, push, PR write, revert, accept, undo or line-comment method is callable from a phone', () => {
    const allowed = new Set<string>(PHONE_REMOTE.methods);
    for (const m of PHONE_NEVER_CALLS) expect(allowed.has(m), m).toBe(false);
    expect([...allowed].filter((m) => m.startsWith('git.'))).toEqual([]);
  });
  it('the one PR write a phone has is sending the failure (a message)', () => {
    expect([...PHONE_REMOTE.methods].filter((m) => m.startsWith('pr.') && m !== 'pr.status' && m !== 'pr.checks' && m !== 'pr.failureReport')).toEqual(['pr.sendFailure']);
  });
});

describe('transcript lines', () => {
  it('a message with line comments is a "Review comments (n)" bubble', () => {
    const m = { parts: [{ type: 'text', text: 'x' }, { type: 'review_comments', items: [{ id: 'a', path: 'src/sort.py', line: 12, endLine: 12, text: 'Why?' }] }] } as never;
    expect(reviewCommentsOf(m)).toMatchObject({ label: 'Review comments (1)' });
    expect(reviewCommentsOf({ parts: [{ type: 'text', text: 'x' }] } as never)).toBeNull();
  });
  it('an agent note is the muted "Told the agent: n files reverted" line', () => {
    const note = 'Note from IDX: ... src/a.ts: whole file put back to before turn 2. src/b.ts: change 2 of 3 put back (lines 4-9).';
    expect(agentNoteOf({ parts: [{ type: 'agent_note', text: note }] } as never)).toEqual({ label: 'Told the agent: 2 files reverted', note });
  });
});

describe('chat title, approval heading, command tokens', () => {
  const ask = (text: string) => [{ role: 'user', parts: [{ type: 'text', text }] }];
  it('a stored title that is not the ask gives way to the first request', () => {
    expect(shownChatTitle('Crop the hero', ask('Resize the hero for a small phone and tell me before you write files.'), 'New chat'))
      .toBe('Resize the hero for a small phone and tell me before you write files.');
    expect(shownChatTitle('Fix the failing build', ask('Add an is_sorted helper with tests.'), 'New chat')).toBe('Add an is_sorted helper with tests.');
  });
  it('a stored title that starts the ask stays, and an empty thread keeps the stored title', () => {
    expect(shownChatTitle('Add an is_sorted helper', ask('Add an is_sorted helper with tests.'), 'New chat')).toBe('Add an is_sorted helper');
    expect(shownChatTitle('Sort helper', [], 'New chat')).toBe('Sort helper');
    expect(shownChatTitle('', [], 'New chat')).toBe('New chat');
  });
  it('the approval heading is the risk sentence, with a final period, and does not repeat the request title', () => {
    expect(asSentence('You asked to review fixes before they are pushed')).toBe('You asked to review fixes before they are pushed.');
    expect(asSentence('Already done.')).toBe('Already done.');
    expect(approvalHeading('Reset the branch', 'This throws away commits that are not on the remote')).toEqual({
      heading: 'This throws away commits that are not on the remote.',
      reasonIsHeading: true,
    });
    expect(approvalHeading('Run the resize', null)).toEqual({ heading: 'Run the resize', reasonIsHeading: false });
  });
  it('a branch hyphen is not a line-break hyphen', () => {
    const shown = keepCommandTokens('git push -u origin feat/sort-helper');
    expect(shown).toContain('feat/sort\u2011helper');
    expect(shown).toContain(' -u ');
    expect(shown.replaceAll('\u2011', '-')).toBe('git push -u origin feat/sort-helper');
    expect(keepCommandTokens('pnpm -r test')).toBe('pnpm -r test');
  });
});
