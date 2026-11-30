import { screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { usePrefs } from '../theme/prefs';
import type { MetricsWeek } from '@idx/protocol/observability';
import type { Message, ModelInfo, Part } from '../host/rpc';
import { makeMessage, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { MODELS } from '#config';
import { usageByModel } from '../settings/Diagnostics';
import { buildTimeline } from './timeline';
import { usageLine, type Usage } from './usage';
import { WorkRow } from './WorkRow';
beforeEach(() => usePrefs.getState().update({ showTurnUsage: true }));
afterEach(() => usePrefs.getState().update({ showTurnUsage: false }));

/** ticket 155: the per-turn footer names the turn's model; "Your week" splits usage by model name. Synthetic ids only. */
const usage = (o: Partial<Usage> = {}): Usage => ({
  type: 'usage', inputTokens: 21_800, outputTokens: 13, durationMs: 6_000, costUsd: 0, totalCostUsd: 0, totalTokens: 21_813, ...o,
});
const models: ModelInfo[] = [
  { value: 'default', displayName: 'Default', resolvedModel: 'vendor-big-2', isDefault: true },
  { value: 'big', displayName: 'Big', resolvedModel: 'vendor-big-2' },
];
const turn = (u: Part, tools: boolean): Message[] => [
  makeMessage({ id: 'u1', sessionId: 's1', role: 'user', parts: [textPart('go')], ts: 10 }),
  makeMessage({ id: 'a1', sessionId: 's1', role: 'assistant', ts: 11,
    parts: tools ? [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }, textPart('done')] : [textPart('done')] }),
  makeMessage({ id: 'turn:1', sessionId: 's1', role: 'system', ts: 12, parts: tools ? [{ type: 'worked', durationMs: 6_000, toolCount: 1 }, u] : [u] }),
];

describe('ticket 155 model per turn: footer', () => {
  it('usageLine leads with the model name only when one is given', () => {
    expect(usageLine(usage(), { modelLabel: 'Gemini 4 Argon' })).toBe('Gemini 4 Argon · 21.8k in · 13 out · 6s · cost not measured');
    expect(usageLine(usage())).toBe('21.8k in · 13 out · 6s · cost not measured');
    expect(usageLine(usage(), {})).toBe('21.8k in · 13 out · 6s · cost not measured');
  });

  it('a Gemini turn reads by its id shape; the Worked row title carries it (no store needed)', () => {
    const items = buildTimeline(turn(usage({ model: 'gemini-4-argon' }), true), false);
    const work = items.find((i) => i.kind === 'work') as Extract<typeof items[number], { kind: 'work' }>;
    renderWithIdx(<WorkRow item={work} now={0} />);
    expect(document.querySelector<HTMLElement>('[data-work-head] button')!).toHaveAttribute('aria-description', 'Gemini 4 Argon · 21.8k in · 13 out · 6s · cost not measured');
    expect(document.querySelector<HTMLElement>('[data-work-head] button')!).not.toHaveAttribute('title');
  });

  it('a Claude turn names its resolved id from the chat list on the Worked title; a turn without a model has no prefix', () => {
    const named = buildTimeline(turn(usage({ model: 'vendor-big-2', costUsd: 0.01, totalCostUsd: 0.01 }), true), false);
    const work = named.find((i) => i.kind === 'work') as Extract<typeof named[number], { kind: 'work' }>;
    const state = { sessions: { s1: makeSession({ id: 's1' }) }, models };
    const { unmount } = renderWithIdx(<WorkRow item={work} now={0} sessionId="s1" />, { state });
    expect(screen.queryByTestId('answer-usage')).toBeNull();
    expect(document.querySelector<HTMLElement>('[data-work-head] button')!).toHaveAttribute('aria-description', 'Big · 21.8k in · 13 out · 6s');
    expect(document.querySelector<HTMLElement>('[data-work-head] button')!).not.toHaveAttribute('title');
    unmount();
    const plainItems = buildTimeline(turn(usage(), true), false);
    const plain = plainItems.find((i) => i.kind === 'work') as Extract<typeof plainItems[number], { kind: 'work' }>;
    renderWithIdx(<WorkRow item={plain} now={0} sessionId="s1" />, { state });
    expect(document.querySelector<HTMLElement>('[data-work-head] button')!).toHaveAttribute('aria-description', '21.8k in · 13 out · 6s · cost not measured');
    expect(document.querySelector<HTMLElement>('[data-work-head] button')!).not.toHaveAttribute('title');
  });
});

describe('ticket 155 Your week: usage split by model', () => {
  const week = (values: Record<string, number>): MetricsWeek => ({ days: [{ day: '2026-10-14', values }], timings: {} }) as never;

  it('names each model, merges an alias with the id it resolves to, and keeps the agent default as the default-model label', () => {
    const rows = usageByModel(week({
      'tokens.in.vendor-big-2': 1000, 'tokens.out.vendor-big-2': 10, 'cost.vendor-big-2': 0.5,
      'tokens.in.big': 500, 'tokens.out.big': 5, 'cost.big': 0.25,
      'tokens.in.gemini-4-argon': 200, 'tokens.out.gemini-4-argon': 2,
      'tokens.in.default': 50, 'tokens.out.default': 1, 'cost.default': 0.01,
    }), models);
    expect(rows).toEqual([
      { name: 'Big', ids: ['vendor-big-2', 'big'], tokensIn: 1500, tokensOut: 15, cost: 0.75 },
      { name: 'Gemini 4 Argon', ids: ['gemini-4-argon'], tokensIn: 200, tokensOut: 2, cost: 0 },
      { name: MODELS.autoLabel, ids: ['default'], tokensIn: 50, tokensOut: 1, cost: 0.01 },
    ]);
  });
});
