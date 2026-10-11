import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { Message, Part } from '../host/rpc';
import { makeMessage, makeProject, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { formatTokens, formatUsd } from '../lib/format';
import { latestUsage, usageLine } from './usage';
import { buildTimeline } from './timeline';
import { WorkRow } from './WorkRow';
import { SessionHeader } from './SessionHeader';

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
    expect(usageLine(usage() as Extract<Part, { type: 'usage' }>)).toBe('7k in · 300 out · 43s · ≈ $0.05');
    render(<WorkRow item={work as Extract<typeof items[number], { kind: 'work' }>} now={0} />);
    expect(screen.getByRole('button', { name: /Worked for 43s/ })).toHaveAttribute('title', '7k in · 300 out · 43s · ≈ $0.05');
  });
  it('the header shows the session running total from the newest turn', () => {
    const messages = [...turn(1, usage()), ...turn(2, usage({ costUsd: 0.03, totalCostUsd: 0.08, totalTokens: 15_700 }))];
    expect(latestUsage(messages)).toMatchObject({ totalCostUsd: 0.08 });
    renderWithIdx(<SessionHeader />, { state: {
      activeProjectId: 'p1', projects: { p1: makeProject({ id: 'p1' }) }, activeSessionByProject: { p1: 's1' },
      sessions: { s1: makeSession({ id: 's1', projectId: 'p1' }) }, messages: { s1: messages },
    } });
    const total = screen.getByTestId('session-usage');
    expect(total).toHaveTextContent('≈ $0.08 · 15.7k tokens');
    expect(total.getAttribute('title')).toMatch(/estimate/i);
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
  it('the answer carries the turn usage and its action row shows it; turns with a work row do not repeat it', async () => {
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
    renderWithIdx(<AnswerActions sessionId="s1" answer={answer!} latest />, { state: { sessions: { s1: makeSession({ id: 's1' }) } } });
    expect(screen.getByTestId('answer-usage')).toHaveTextContent('7k in · 300 out · 3s · ≈ $0.01');
    const withWork = buildTimeline(turn(1, usage()), false).find((i) => i.kind === 'text' && i.answer);
    expect(withWork?.kind === 'text' ? withWork.answer?.usage : 'x').toBeUndefined();
  });
});
