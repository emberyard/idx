import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { AWAY_ANSWER } from '@idx/protocol/config-away';
import type { HostSettings } from '@idx/protocol/schemas';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ApprovalService } from '../src/approvals/approval-service.js';

let dir: string;
let now = 1_000_000;
let settings: Partial<HostSettings>;
let mode = 'bypass';
let allowed = true;
const answers: Array<{ id: string; extra: unknown }> = [];
const notes: string[] = [];

const make = () => new ApprovalService({
  now: () => now, log: () => {}, home: '/Users/me', file: join(dir, 'approvals.jsonl'),
  settings: { get: () => ({ sandboxCleanupDays: 14, ...settings }) },
  session: () => ({ cwd: '/Users/me/proj', mode, projectId: 'pr1' }),
  allow: async () => {},
  awayAllowed: () => allowed,
  answerAway: async (_s, id, extra) => { answers.push({ id, extra }); },
  noteAway: (_s, _id, what) => { notes.push(what); },
});
const question = (id: string, labels = ['jest', 'vitest (Recommended)'], text = 'Which runner?') => ({ id, tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: text, header: 'h', multiSelect: false, options: labels.map((label) => ({ label, description: '' })) }] } });
const MIN = 60_000;

beforeEach(() => { vi.useFakeTimers(); dir = mkdtempSync(join(tmpdir(), 'idx-away-')); settings = {}; mode = 'bypass'; allowed = true; answers.length = 0; notes.length = 0; now = 1_000_000; });
afterEach(() => { vi.useRealTimers(); rmSync(dir, { recursive: true, force: true }); });

describe('Answer for me when away (IDX-742)', () => {
  it('away after the default 3 minutes: the first option is answered (an agent "Recommended" label is ignored, finding 24), noted and logged', async () => {
    const a = make();
    expect(a.watchAway('s1', question('q1'))).toBe('choice');
    await vi.advanceTimersByTimeAsync(3 * MIN - 1000);
    expect(answers).toEqual([]);
    now += 3 * MIN;
    await vi.advanceTimersByTimeAsync(2000);
    expect(answers).toEqual([{ id: 'q1', extra: { answers: { 'Which runner?': 'jest' } } }]);
    expect(notes).toEqual(['jest']);
    expect(a.entries()[0]).toMatchObject({ id: 'q1', outcome: 'away-chose', summary: 'jest' });
  });

  it('IDX-786: Wait for me (0 minutes) never answers', async () => {
    settings = { approvalAwayMinutes: 0 };
    const a = make();
    a.watchAway('s1', question('q1'));
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(answers).toEqual([]);
  });

  it('the wait is the setting (Reset = 3)', async () => {
    settings = { approvalAwayMinutes: 1 };
    const a = make();
    a.watchAway('s1', question('q1'));
    await vi.advanceTimersByTimeAsync(MIN + 1000);
    expect(answers).toHaveLength(1);
  });

  it('you at the keyboard when the time is up: it looks again, and answers only once you are away', async () => {
    const a = make();
    a.setFocus('w1', true, 's1');
    a.presence({ idleMs: 0, locked: false, asleep: false, appFocused: true });
    a.watchAway('s1', question('q1'));
    await vi.advanceTimersByTimeAsync(3 * MIN + 1000);
    expect(answers).toEqual([]);
    now += 3 * MIN;
    a.presence({ idleMs: 0, locked: true, asleep: false, appFocused: true });
    await vi.advanceTimersByTimeAsync(AWAY_ANSWER.recheckMs + 1000);
    expect(answers).toHaveLength(1);
  });

  it('answering yourself first cancels it', async () => {
    const a = make();
    a.watchAway('s1', question('q1'));
    a.resolved('q1', 'allow');
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(answers).toEqual([]);
  });

  it('never: critical words, free text, tool approvals, held Bypass requests, forms', async () => {
    const a = make();
    expect(a.watchAway('s1', question('c1', ['Yes (Recommended)', 'No'], 'Deploy to production?'))).toBe('critical');
    expect(a.watchAway('s1', { id: 'c2', tool: 'AskUserQuestion', isQuestion: true, input: { questions: [{ question: 'Name?', options: [] }] } })).toBe('critical');
    expect(a.watchAway('s1', { id: 'c3', tool: 'Bash', input: { command: 'npm publish' } })).toBe('critical');
    expect(a.watchAway('s1', { id: 'c4', tool: 'mcp__x__ask', input: {}, elicitation: { mode: 'form' } })).toBe('critical');
    await vi.advanceTimersByTimeAsync(60 * MIN);
    expect(answers).toEqual([]);
  });

  it('finding 24: a plan is never approved for the person, in any mode, however long they are away', async () => {
    for (const m of ['plan', 'ask', 'accept-edits', 'bypass']) {
      mode = m;
      const a = make();
      expect(a.watchAway('s1', { id: `p-${m}`, tool: 'ExitPlanMode', input: { plan: 'Add a test.' } })).toBe('plan');
      now += 60 * MIN;
      await vi.advanceTimersByTimeAsync(60 * MIN);
    }
    expect(answers).toEqual([]);
    expect(notes).toEqual([]);
  });

  it('the Labs switch off: nothing is armed, and a switch turned off while it waited stops it', async () => {
    allowed = false;
    const a = make();
    a.watchAway('s1', question('q1'));
    await vi.advanceTimersByTimeAsync(10 * MIN);
    expect(answers).toEqual([]);
    allowed = true;
    a.watchAway('s1', question('q2'));
    allowed = false;
    now += 3 * MIN;
    await vi.advanceTimersByTimeAsync(3 * MIN + 1000);
    expect(answers).toEqual([]);
  });
});
