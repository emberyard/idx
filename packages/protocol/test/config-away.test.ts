import { describe, expect, it } from 'vitest';
import { AWAY_ANSWER, awayAnswers, awayPlanMode, classifyWaiting, isAway, mentionsCritical } from '../src/config-away.js';

const ask = (questions: unknown[]) => ({ tool: 'AskUserQuestion', isQuestion: true, input: { questions } });
const q = (question: string, labels: string[], multiSelect = false) => ({ question, header: 'h', multiSelect, options: labels.map((label) => ({ label, description: '' })) });

describe('IDX-742 away answer: critical or not', () => {
  it('a question with options and nothing risky is a choice', () => {
    expect(classifyWaiting(ask([q('Which test runner?', ['vitest (Recommended)', 'jest'])]))).toBe('choice');
  });
  it('a plan approval is a plan', () => {
    expect(classifyWaiting({ tool: 'ExitPlanMode', input: { plan: '1. Add a unit test\n2. Wire the setting' } })).toBe('plan');
  });
  it('free text (no options) is critical, and so is one question without options among several', () => {
    expect(classifyWaiting(ask([q('What should it be called?', [])]))).toBe('critical');
    expect(classifyWaiting(ask([q('Runner?', ['a', 'b']), q('Name?', [])]))).toBe('critical');
    expect(classifyWaiting({ tool: 'AskUserQuestion', isQuestion: true, input: {} })).toBe('critical');
  });
  it('tool approvals, held requests and forms are critical', () => {
    expect(classifyWaiting({ tool: 'Bash', input: { command: 'npm publish' } })).toBe('critical');
    expect(classifyWaiting({ tool: 'Edit', input: {} })).toBe('critical');
    expect(classifyWaiting({ tool: 'mcp__x__form', input: {}, elicitation: { mode: 'form' } })).toBe('critical');
  });
  it.each([
    ['Deploy to production now?', ['Yes (Recommended)', 'No']],
    ['Which database?', ['Delete the old table (Recommended)', 'Keep it']],
    ['Use a paid GPU?', ['Yes', 'No']],
    ['Where is the API key?', ['.env (Recommended)', 'vault']],
    ['Overwrite the file?', ['Overwrite', 'Skip']],
  ])('money, deletes, publishing and secrets wait: %s', (question, labels) => {
    expect(classifyWaiting(ask([q(question as string, labels as string[])]))).toBe('critical');
  });
  it('a plan that talks about deploying waits', () => {
    expect(classifyWaiting({ tool: 'ExitPlanMode', input: { plan: 'Then deploy to production.' } })).toBe('critical');
  });
  it('word matching is whole-word: "product" and "credits" screens do not trip "prod"', () => {
    expect(mentionsCritical('product page')).toBe(false);
    expect(mentionsCritical('the prod server')).toBe(true);
  });
});

describe('IDX-742 away answer: what it picks', () => {
  it('finding 24: always the first option, never the one the agent labelled Recommended; multi-select gets a one-item list', () => {
    const r = awayAnswers({ questions: [q('Runner?', ['jest', 'vitest (Recommended)']), q('Which?', ['a', 'b'], true)] })!;
    expect(r.answers).toEqual({ 'Runner?': 'jest', 'Which?': ['a'] });
    expect(r.what).toBe('jest · a');
  });
  it('no options: nothing to pick', () => { expect(awayAnswers({ questions: [q('Name?', [])] })).toBeNull(); });
  it('a plan keeps the chat\'s mode when a plan may switch to it, else Accept edits', () => {
    expect(awayPlanMode('bypass').mode).toBe('bypass');
    expect(awayPlanMode('plan').mode).toBe('accept-edits');
    expect(awayPlanMode('dont-ask').mode).toBe('accept-edits');
  });
});

describe('IDX-742 away answer: presence', () => {
  const p = (o: Partial<{ idleMs: number; locked: boolean; asleep: boolean; appFocused: boolean; at: number }> = {}) => ({ idleMs: 0, locked: false, asleep: false, appFocused: true, at: 1000, ...o });
  it('idle, locked or asleep is away even with a window in front', () => {
    expect(isAway({ presence: p({ idleMs: AWAY_ANSWER.idleMs }), windowFocused: true, now: 2000 })).toBe(true);
    expect(isAway({ presence: p({ locked: true }), windowFocused: true, now: 2000 })).toBe(true);
    expect(isAway({ presence: p({ asleep: true }), windowFocused: true, now: 2000 })).toBe(true);
  });
  it('active and a window in front is not away', () => {
    expect(isAway({ presence: p(), windowFocused: true, now: 2000 })).toBe(false);
    expect(isAway({ presence: p({ idleMs: 5000 }), windowFocused: false, now: 2000 })).toBe(false); // main says a window is focused
  });
  it('no window in front (neither main nor the renderers) is away', () => {
    expect(isAway({ presence: p({ appFocused: false }), windowFocused: false, now: 2000 })).toBe(true);
  });
  it('a stale or missing presence report falls back to the focus reports', () => {
    expect(isAway({ presence: p({ locked: true, at: 1 }), windowFocused: true, now: 1 + AWAY_ANSWER.presenceStaleMs + 1 })).toBe(false);
    expect(isAway({ presence: null, windowFocused: false, now: 5 })).toBe(true);
    expect(isAway({ presence: null, windowFocused: true, now: 5 })).toBe(false);
  });
});
