import { screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { usePrefs } from '../theme/prefs';
import type { Message, Part } from '../host/rpc';
import { makeMessage, makeProfile, makeSession, textPart } from '../test/fixtures';
import { renderWithIdx } from '../test/render';
import { usedModelEntries } from './usedModels';
import { Transcript } from './Transcript';
import { buildTimeline } from './timeline';
import { modelsUsed, usageBriefLine, type Usage } from './usage';
import { afterEach as afterEachLayout, beforeEach as beforeEachLayout } from 'vitest';
import { setSimplerForTest } from '../store/labs';

// ticket 737: these tests cover the old layout (Labs ▸ Simpler layout Off); the Simpler layout has its own tests.
beforeEachLayout(() => setSimplerForTest(false));
afterEachLayout(() => setSimplerForTest(null));

// ticket 632: the token line under answers is off by default; these tests are about the line, so they turn it on.
beforeEach(() => usePrefs.getState().update({ showTurnUsage: true }));
afterEach(() => usePrefs.getState().update({ showTurnUsage: false }));

/** ticket 187: every finished reply has an always-visible footer; a repeat of the same model is brief; models used in this chat. Synthetic ids. */
const usage = (o: Partial<Usage> = {}): Usage => ({ type: 'usage', inputTokens: 21_600, outputTokens: 35, durationMs: 2000, costUsd: 0, totalCostUsd: 0, totalTokens: 21_635, model: 'vendor-big-2', requestedModel: 'auto', profileId: 'gem', ...o });
const prompt = (n: number): Message => makeMessage({ id: `u${n}`, sessionId: 's1', role: 'user', parts: [textPart(`q${n}`)], ts: n * 10 });
const reply = (n: number, parts: Part[], u?: Usage): Message[] => [
  makeMessage({ id: `a${n}`, sessionId: 's1', role: 'assistant', parts, ts: n * 10 + 1 }),
  ...(u ? [makeMessage({ id: `turn:${n}`, sessionId: 's1', role: 'system', parts: [{ type: 'worked' as const, durationMs: 2000, toolCount: 0 }, u], ts: n * 10 + 2 })] : []),
];
const state = (messages: Message[], extra: Record<string, unknown> = {}) => ({
  state: {
    activeProjectId: 'p1', sessions: { s1: makeSession({ id: 's1', projectId: 'p1', kind: 'gemini', profileId: 'gem', model: 'auto', providerSessionId: 'prov' }) },
    profiles: [makeProfile({ id: 'gem', provider: 'gemini', kind: 'gemini-default' })],
    models: [{ value: 'auto', displayName: 'Auto' }, { value: 'vendor-big-2', displayName: 'Vendor Big 2' }, { value: 'vendor-small-1', displayName: 'Vendor Small 1' }],
    messages: { s1: messages }, messagesLoad: { s1: { status: 'ready' as const, error: null } }, permissions: { s1: [] }, ...extra,
  },
});

describe('ticket 187: a footer on every reply', () => {
  const thought: Part = { type: 'thinking', text: 'hmm' };
  const msgs = [
    prompt(1), ...reply(1, [textPart('one')], usage()),
    prompt(2), ...reply(2, [thought, textPart('two (after a Thought block)')], usage()),
    prompt(3), ...reply(3, [{ type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'ls' } }], usage({ model: 'vendor-small-1' })), // tool-only turn: no prose
    prompt(4), ...reply(4, [textPart('four')], usage({ model: 'vendor-small-1' })),
  ];
  it('shows a footer for text, thought-then-text, tool-only turns, always visible (not behind hover)', () => {
    renderWithIdx(<Transcript sessionId="s1" />, state(msgs));
    const footers = screen.getAllByTestId('answer-usage');
    expect(footers).toHaveLength(4);
    for (const f of footers) expect(f.closest('.opacity-0')).toBeNull(); // never inside the hover-only group
  });
  it('the first footer is full ("Auto → Vendor Big 2 · …"); the same model right after is brief; a change names the model again', () => {
    renderWithIdx(<Transcript sessionId="s1" />, state(msgs));
    const t = screen.getAllByTestId('answer-usage').map((f) => f.textContent);
    expect(t[0]).toBe('Auto → Vendor Big 2 · 21.6k in · 35 out · 2s · cost not measured');
    expect(t[1]).toBe('35 out · cost not measured'); // this turn has a "Thought for 2s" row: the time is said there, once (ticket 230)
    expect(t[2]).toBe("Auto → Vendor Small 1 · 21.6k in · 35 out · cost not measured"); // model changed (tool-only turn, footer under its work row)
    expect(t[3]).toBe('35 out · 2s · cost not measured'); // text-only turn: no work row, so the footer keeps the time
    expect(screen.getAllByTestId('answer-usage')[1]!.getAttribute('title')).toContain('Vendor Big 2'); // the title keeps the full line
  });
  it('the timeline marks a tool-only turn\'s work row for a footer, and an answer with its usage even after a Thought', () => {
    const items = buildTimeline(msgs, false);
    const work = items.filter((i) => i.kind === 'work');
    expect(work.some((w) => w.kind === 'work' && w.footer === true)).toBe(true);
    const answers = items.filter((i) => i.kind === 'text' && i.answer);
    expect(answers.every((a) => a.kind === 'text' && a.answer?.usage !== undefined)).toBe(true);
  });
  it('a turn read back from a terminal has no usage: no footer, never a wrong model', () => {
    renderWithIdx(<Transcript sessionId="s1" />, state([prompt(1), ...reply(1, [textPart('from the terminal')])]));
    expect(screen.queryByTestId('answer-usage')).toBeNull();
  });
  it('brief line keeps the cost for a metered account', () => {
    expect(usageBriefLine(usage({ costUsd: 0.02, totalCostUsd: 0.02 }), { metered: true })).toBe('35 out · 2s · ≈ $0.02');
  });
});

describe('ticket 187: models used in this chat', () => {
  const msgs = [
    prompt(1), ...reply(1, [textPart('a')], usage({ durationMs: 2000 })),
    prompt(2), ...reply(2, [textPart('b')], usage({ durationMs: 3000, inputTokens: 1000, outputTokens: 5 })),
    prompt(3), ...reply(3, [textPart('c')], usage({ model: 'vendor-small-1', requestedModel: 'vendor-small-1', durationMs: 1000 })),
    ...reply(9, [textPart('from terminal')]),
  ];
  it('aggregates per real model, newest first; turns without a model are not counted', () => {
    const rows = modelsUsed(msgs);
    expect(rows.map((r) => [r.model, r.replies, r.ms, r.inputTokens, r.outputTokens])).toEqual([['vendor-small-1', 1, 1000, 21_600, 35], ['vendor-big-2', 2, 5000, 22_600, 40]]);
  });
  it('the Model menu ends with the per-model summary (Gemini and Claude chats); the header has no model chip (ticket 230)', () => {
    const entries = usedModelEntries({ requested: null, kind: 'gemini', models: [{ value: 'vendor-big-2', displayName: 'Vendor Big 2' }, { value: 'vendor-small-1', displayName: 'Vendor Small 1' }], messages: msgs, metered: false });
    const labels = entries.flatMap((e) => (e.kind === 'label' ? [e.label] : []));
    expect(labels[0]).toMatch(/Used in this chat \(answering as/i);
    expect(labels.some((l) => /Vendor Big 2 · 2 replies · 5s · 22\.6k in · 40 out/.test(l))).toBe(true);
    expect(labels.some((l) => /Vendor Small 1 · 1 reply · 1s/.test(l))).toBe(true);
  });
  it('a Claude chat adds the summary once it has a reply, none before', () => {
    expect(usedModelEntries({ requested: null, kind: 'claude', models: [], messages: [], metered: false })).toEqual([]);
    expect(usedModelEntries({ requested: null, kind: 'claude', models: [], messages: msgs, metered: false }).length).toBeGreaterThan(0);
  });
});

describe('ticket 632: the token line is hidden by default', () => {
  it('off: no footer under the answer or the work row; on: it shows again', () => {
    usePrefs.getState().update({ showTurnUsage: false });
    const msgs = [prompt(1), ...reply(1, [textPart('one')], usage())];
    const { unmount } = renderWithIdx(<Transcript sessionId="s1" />, state(msgs));
    expect(screen.queryByTestId('answer-usage')).toBeNull();
    unmount();
    usePrefs.getState().update({ showTurnUsage: true });
    renderWithIdx(<Transcript sessionId="s1" />, state(msgs));
    expect(screen.getAllByTestId('answer-usage')).toHaveLength(1);
  });
});
