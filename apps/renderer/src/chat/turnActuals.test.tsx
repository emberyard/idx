import { screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { makeMessage, makeProfile, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { Transcript } from './Transcript';
import { buildTimeline } from './timeline';
import type { Usage } from './usage';

/**
 * IDX-693: IDX owns actuals. The turn's Worked line shows IDX's own time, the cost for a metered account, and the agent's "Expected: …"
 * from this turn against IDX's clock. The agent never has to write any of it. Synthetic ids and text.
 */
const usage = (o: Partial<Usage> = {}): Usage => ({ type: 'usage', inputTokens: 9_000, outputTokens: 1_200, durationMs: 192_000, costUsd: 0.42, totalCostUsd: 0.42, totalTokens: 10_200, profileId: 'acct', ...o });
const tool: Part = { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } };
const result: Part = { type: 'tool_result', id: 't1', output: 'a.txt', isError: false };
const turn = (said: string, workedMs: number, u: Usage = usage({ durationMs: workedMs })): Message[] => [
  makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 10 }),
  makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart(said), tool], ts: 11 }),
  makeMessage({ id: 'r1', sessionId: 's1', role: 'user', parts: [result], ts: 12 }),
  makeMessage({ id: 'a2', sessionId: 's1', role: 'assistant', parts: [textPart('Done.')], ts: 13 }),
  makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: workedMs, toolCount: 1 }, u], ts: 14 }),
];
const state = (messages: Message[], metered: boolean) => ({
  state: {
    activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'acct' }) },
    profiles: [makeProfile({ id: 'acct', provider: 'claude', metered })],
    messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } }, permissions: { s1: [] },
  },
});
const workLabel = () => document.querySelector('[data-work-label]')!;

describe('IDX-693 actuals on the Worked line', () => {
  it('an expectation the agent wrote is set against IDX\'s clock for the whole turn; over 25% is marked', () => {
    const items = buildTimeline(turn('Checking.\nExpected: about 1 minute.', 192_000), false);
    const work = items.find((i) => i.kind === 'work');
    expect(work).toMatchObject({ expected: { label: 'about 1 minute', actualMs: 192_000, over: true } });
    const ok = buildTimeline(turn('Expected: 3–4 min', 192_000), false).find((i) => i.kind === 'work');
    expect(ok).toMatchObject({ expected: { label: '3–4 min', over: false } });
  });

  it('shows "expected …" on the row, with IDX\'s measured time in the hover text', () => {
    renderWithIdx(<Transcript sessionId="s1" />, state(turn('Expected: about 1 minute.', 192_000), false));
    const note = document.querySelector('[data-expected]')!;
    expect(note.getAttribute('data-expected')).toBe('over');
    expect(note.textContent).toBe(' · expected about 1 minute (over)');
    expect(note.getAttribute('title')).toContain('IDX measured 3m 12s, more than 25% over');
    expect(workLabel().textContent).toContain('Worked for 3m 12s');
  });

  it('no "Expected" line in the turn: no note (IDX never invents an expectation to compare against)', () => {
    renderWithIdx(<Transcript sessionId="s1" />, state(turn('Last turn was 8s and about $0.08, against an estimate of 4 minutes.', 192_000), false));
    expect(document.querySelector('[data-expected]')).toBeNull();
  });

  it('the cost shows on the Worked line for a metered account only (on a plan a dollar figure reads like a bill)', () => {
    const { unmount } = renderWithIdx(<Transcript sessionId="s1" />, state(turn('Checking.', 192_000), true));
    expect(document.querySelector('[data-turn-cost]')?.textContent).toBe(' · ≈ $0.42');
    unmount();
    renderWithIdx(<Transcript sessionId="s1" />, state(turn('Checking.', 192_000), false));
    expect(document.querySelector('[data-turn-cost]')).toBeNull();
    expect(screen.queryByText(/\$0\.42/)).toBeNull();
  });
});
