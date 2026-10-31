import { render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { usePrefs } from '../theme/prefs';
import type { Message, Part } from '../host/rpc';
import { makeMessage, makeProfile, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { formatTokens, formatUsd } from '../lib/format';
import { costText, latestUsage, usageLine } from './usage';
import { buildTimeline } from './timeline';
import { WorkRow } from './WorkRow';
import { SessionHeader } from './SessionHeader';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests.
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

// ticket 632: the token line under answers is off by default; these tests are about the line, so they turn it on.
beforeEach(() => usePrefs.getState().update({ showTurnUsage: true }));
afterEach(() => usePrefs.getState().update({ showTurnUsage: false }));

const usage = (o: Partial<Extract<Part, { type: 'usage' }>> = {}): Part => ({
  type: 'usage', inputTokens: 7000, outputTokens: 300, durationMs: 43_000, costUsd: 0.05, totalCostUsd: 0.05, totalTokens: 7300, ...o,
});
const turn = (n: number, u: Part): Message[] => [
  makeMessage({ id: `u${n}`, sessionId: 's1', role: 'user', parts: [textPart('go')], ts: n * 10 }),
  makeMessage({ id: `a${n}`, sessionId: 's1', role: 'assistant', parts: [{ type: 'tool_use', id: `t${n}`, name: 'Bash', input: { command: 'ls' } }, textPart('done')], ts: n * 10 + 1 }),
  makeMessage({ id: `turn:${n}`, sessionId: 's1', role: 'system', parts: [{ type: 'worked', durationMs: 43_000, toolCount: 1 }, u], ts: n * 10 + 2 }),
];

describe('format', () => {
  it('tokens and dollars read short', () => {
    expect([950, 7300, 15_700, 1_250_000].map(formatTokens)).toEqual(['950', '7.3k', '15.7k', '1.3M']);
    expect([0, 0.004, 0.05, 1.234].map(formatUsd)).toEqual(['$0.00', '<$0.01', '$0.05', '$1.23']);
  });
});

describe('usage on the Worked row and the session total (audit Next)', () => {
  it('the work item carries the turn usage; hovering Worked for… shows tokens, time and cost', () => {
    const items = buildTimeline(turn(1, usage()), false);
    const work = items.find((i) => i.kind === 'work');
    expect(work && work.kind === 'work' ? work.usage : null).toMatchObject({ inputTokens: 7000, costUsd: 0.05 });
    // ticket 147: dollars only on a metered account; a subscription turn is included in the plan.
    expect(usageLine(usage() as Extract<Part, { type: 'usage' }>, { metered: true })).toBe('7k in · 300 out · 43s · ≈ $0.05');
    expect(usageLine(usage() as Extract<Part, { type: 'usage' }>)).toBe('7k in · 300 out · 43s');
    const { unmount } = render(<WorkRow item={work as Extract<typeof items[number], { kind: 'work' }>} now={0} metered />);
    expect(screen.getByRole('button', { name: /Worked for 43s/ })).toHaveAttribute('title', '7k in · 300 out · 43s · ≈ $0.05');
    unmount();
    render(<WorkRow item={work as Extract<typeof items[number], { kind: 'work' }>} now={0} />);
    expect(screen.getByRole('button', { name: /Worked for 43s/ })).toHaveAttribute('title', '7k in · 300 out · 43s');
  });
  it('metered account: the header shows the running cost; the summed tokens are labelled "processed", not context', () => {
    const messages = [...turn(1, usage()), ...turn(2, usage({ costUsd: 0.03, totalCostUsd: 0.08, totalTokens: 15_700 }))];
    expect(latestUsage(messages)).toMatchObject({ totalCostUsd: 0.08 });
    renderWithIdx(<SessionHeader />, { state: {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'key' }) }, messages: { s1: messages },
      profiles: [makeProfile({ id: 'key', kind: 'claude-api-key', metered: true })],
    } });
    const total = screen.getByTestId('session-usage');
    expect(total).toHaveTextContent('≈ $0.08');
    expect(total.getAttribute('title')).toMatch(/estimate/i);
    expect(total.getAttribute('title')).toMatch(/15\.7k tokens processed across all turns/);
  });
  it('ticket 147: a subscription (Max/Pro/Team) chat shows no dollar figure and no cumulative total', () => {
    const messages = [...turn(1, usage({ costUsd: 0.18, totalCostUsd: 0.85, totalTokens: 587_374 }))];
    renderWithIdx(<SessionHeader />, { state: {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1', profileId: 'personal' }) }, messages: { s1: messages },
      profiles: [makeProfile({ id: 'personal', kind: 'claude-default', metered: false })],
    } });
    expect(screen.queryByTestId('session-usage')).toBeNull();
    expect(document.body.textContent).not.toMatch(/\$0\.85|587/);
  });
  it('no usage yet: no total', () => {
    renderWithIdx(<SessionHeader />, { state: {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, messages: { s1: [] },
    } });
    expect(screen.queryByTestId('session-usage')).toBeNull();
  });
});

describe('usage on text-only turns (no Worked row)', () => {
  it('the answer carries the turn usage and its action row shows it; turns with a work row carry it too (ticket 187: every reply has a footer)', async () => {
    const { AnswerActions } = await import('./AnswerActions');
    const textOnly: Message[] = [
      makeMessage({ id: 'u9', sessionId: 's1', role: 'user', parts: [textPart('hi')], ts: 1 }),
      makeMessage({ id: 'a9', sessionId: 's1', role: 'assistant', parts: [textPart('hello')], ts: 2 }),
      makeMessage({ id: 'turn:9', sessionId: 's1', role: 'system', parts: [usage({ durationMs: 3000, costUsd: 0.01 })], ts: 3 }),
    ];
    const items = buildTimeline(textOnly, false);
    expect(items.some((i) => i.kind === 'work')).toBe(false);
    const answer = items.find((i) => i.kind === 'text' && i.answer)?.kind === 'text' ? (items.find((i) => i.kind === 'text' && i.answer) as Extract<typeof items[number], { kind: 'text' }>).answer : undefined;
    expect(answer?.usage).toMatchObject({ costUsd: 0.01 });
    const { unmount } = renderWithIdx(<AnswerActions sessionId="s1" answer={answer!} latest />, { state: { sessions: { s1: makeSession({ id: 's1', profileId: 'key' }) }, profiles: [makeProfile({ id: 'key', metered: true })] } });
    expect(screen.getByTestId('answer-usage')).toHaveTextContent('7k in · 300 out · 3s · ≈ $0.01');
    unmount();
    renderWithIdx(<AnswerActions sessionId="s1" answer={answer!} latest />, { state: { sessions: { s1: makeSession({ id: 's1' }) } } });
    expect(screen.getByTestId('answer-usage').textContent).toBe('7k in · 300 out · 3s');
    const withWork = buildTimeline(turn(1, usage()), false).find((i) => i.kind === 'text' && i.answer);
    expect(withWork?.kind === 'text' ? withWork.answer?.usage : 'x').toMatchObject({ inputTokens: 7000 });
  });
});

describe('IDX-505: one footer rule for every CLI', () => {
  const u = (o: Partial<Extract<Part, { type: 'usage' }>>) => usage(o) as Extract<Part, { type: 'usage' }>;
  it('a one-call turn (or unknown) still says "in"', () => {
    expect(usageLine(u({ inputTokens: 7000 }))).toBe('7k in · 300 out · 43s');
    expect(usageLine(u({ inputTokens: 7000, calls: 1, lastInputTokens: 7000 }))).toBe('7k in · 300 out · 43s');
  });
  it('a many-step turn leads with the last call (what the meter shows) and calls the sum "processed"', () => {
    expect(usageLine(u({ inputTokens: 362_400, calls: 36, lastInputTokens: 112_000 }))).toBe('112k in context · 362.4k processed · 300 out · 43s');
    // a CLI that reports no last call still never calls the sum "in"
    expect(usageLine(u({ inputTokens: 362_400, calls: 36 }))).toBe('362.4k processed · 300 out · 43s');
  });
});

describe('IDX-594: measured actuals in the footer, never an invented or zero cost', () => {
  const u = (o: Record<string, unknown> = {}) => ({ type: 'usage', inputTokens: 7000, outputTokens: 300, durationMs: 163_000, costUsd: 0, totalCostUsd: 0, totalTokens: 7300, ...o }) as Extract<Part, { type: 'usage' }>;
  it('time is the app-measured duration (2m 43s), and a cost the CLI did not report says "cost not measured", not $0', () => {
    expect(usageLine(u())).toBe('7k in · 300 out · 2m 43s · cost not measured');
    expect(usageLine(u(), { metered: true })).toBe('7k in · 300 out · 2m 43s · cost not measured');
    expect(usageLine(u())).not.toMatch(/\$0|free/i);
  });
  it('a reported cost shows as before (metered only; a plan shows no dollars and no "not measured")', () => {
    expect(usageLine(u({ costUsd: 0.05, totalCostUsd: 0.05 }), { metered: true })).toBe('7k in · 300 out · 2m 43s · ≈ $0.05');
    expect(usageLine(u({ costUsd: 0.05, totalCostUsd: 0.05 }))).toBe('7k in · 300 out · 2m 43s');
    expect(costText(u({ costUsd: 0.05, totalCostUsd: 0.05 }), false)).toBe('');
    expect(costText(u(), undefined)).toBe('cost not measured');
  });
});
