import { TURN_ACTUALS } from '#config';
import { fireEvent, screen } from '@testing-library/react';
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
/** ticket 1940: cost and what was expected are the hover text of the turn's one line. */
const line = () => document.querySelector('[data-turn-fold]')!;

describe('IDX-693 actuals on the Worked line', () => {
  it('an expectation the agent wrote is set against IDX\'s clock for the whole turn; over 25% is marked', () => {
    const items = buildTimeline(turn('Checking.\nExpected: about 1 minute.', 192_000), false);
    const work = items.find((i) => i.kind === 'work');
    expect(work).toMatchObject({ expected: { label: 'about 1 minute', actualMs: 192_000, over: true } });
    const ok = buildTimeline(turn('Expected: 3–4 min', 192_000), false).find((i) => i.kind === 'work');
    expect(ok).toMatchObject({ expected: { label: '3–4 min', over: false } });
  });

  it('marks "over" on the line, with what was expected and IDX\'s measured time in the hover text', () => {
    renderWithIdx(<Transcript sessionId="s1" />, state(turn('Expected: about 1 minute.', 192_000), false));
    const note = document.querySelector('[data-expected]')!;
    expect(note.getAttribute('data-expected')).toBe('over');
    expect(note.textContent).toBe(' · over');
    expect(line().getAttribute('aria-description')).toContain('about 1 minute');
    expect(line().getAttribute('aria-description')).toContain('IDX measured 3m 12s, more than 25% over');
    expect(line()).not.toHaveAttribute('title');
    expect(workLabel().textContent).toBe('Worked 3m 12s · 1 step · over');
  });

  it('IDX-739: the "Expected:" line is not shown in the reply (the line\'s hover carries it); the other words and the stored text stay', () => {
    renderWithIdx(<Transcript sessionId="s1" />, state(turn('Checking the build.\nExpected: about 1 minute.\nStarting now.', 192_000), false));
    fireEvent.click(line()); // ticket 1877: what the agent said before its step is inside the turn's line
    const text = document.body.textContent ?? '';
    expect(text).toContain('Checking the build.');
    expect(text).toContain('Starting now.');
    expect(document.querySelector('[data-interim]')?.textContent).not.toMatch(/Expected:/);
    expect(line().getAttribute('aria-description')).toContain('about 1 minute');
    // display only: the message the host stored still holds the line
    expect(turn('Checking the build.\nExpected: about 1 minute.\nStarting now.', 192_000)[1]!.parts[0]).toMatchObject({ text: expect.stringContaining('Expected: about 1 minute.') });
  });

  it('IDX-739: a reply that is only the "Expected:" line leaves no empty block, and the expectation is on the line\'s hover while the turn still runs', () => {
    const live = [
      makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 10 }),
      makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', parts: [textPart('Expected: 3-4 min'), tool], ts: 11 }),
    ];
    renderWithIdx(<Transcript sessionId="s1" />, { state: { ...state(live, false).state, sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'claude', profileId: 'acct', status: 'working' }) } } });
    expect(document.querySelector('[data-interim]')).toBeNull();
    expect(line().getAttribute('aria-description')).toBe(TURN_ACTUALS.expected.titleLive('3-4 min'));
  });

  it('no "Expected" line in the turn: no note (IDX never invents an expectation to compare against)', () => {
    renderWithIdx(<Transcript sessionId="s1" />, state(turn('Last turn was 8s and about $0.08, against an estimate of 4 minutes.', 192_000), false));
    expect(document.querySelector('[data-expected]')).toBeNull();
  });

  it('the cost is on the Worked line\'s hover for a metered account only (on a plan a dollar figure reads like a bill)', () => {
    const { unmount } = renderWithIdx(<Transcript sessionId="s1" />, state(turn('Checking.', 192_000), true));
    expect(line().getAttribute('aria-description')).toContain('≈ $0.42');
    unmount();
    renderWithIdx(<Transcript sessionId="s1" />, state(turn('Checking.', 192_000), false));
    expect(line().getAttribute('aria-description') ?? '').not.toContain('$');
    expect(screen.queryByText(/\$0\.42/)).toBeNull();
  });
});
