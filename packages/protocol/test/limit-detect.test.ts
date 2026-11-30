import { describe, expect, it } from 'vitest';
import {
  LIMIT_CONTINUE, LIMIT_CONTINUE_COPY, LIMIT_SIM_LINES, agentAccountName, detectLimitMessage, limitWhenLabel, parseLimitReset, resolveLimitAction, usableReset,
  type LimitAccount, type ResolveLimitInput,
} from '../src/config-limit-continue.js';

const now = new Date(2026, 0, 15, 10, 0, 0).getTime();

/** Sentences stored on this Mac (private text removed) or printed by the vendor. Each must be a plan stop. */
const STOPS = [
  "You've hit your weekly limit · resets 3:30pm (Asia/Calcutta)",
  "You've hit your limit · resets 3pm",
  "You've hit your session limit",
  "You've hit your weekly limit",
  "You've hit your Opus limit",
  "You've hit your Sonnet limit",
  "You've hit your individual spend limit",
  'Usage limit reached · limit resets 3:45pm',
  "You've hit your limit",
  "You've hit your limit for Claude messages. Please wait before trying again.",
  'you have exhausted your available usage budget for the current reset window.',
  "You've hit your session limit · resets 3:45pm",
  "You've hit your weekly limit · resets Mon 12:00am",
  "You've hit your Opus limit · resets 3:45pm",
  "You've hit your usage limit. Try again in 4 days 2 hours 46 minutes.",
  "You've hit your usage limit. Upgrade your plan or add credits to continue, or try again at Aug 10, 2026, 5:59 AM.",
  "You've hit your usage limit. Upgrade to Plus to continue using Codex, or try again at Aug 7th, 2026 12:39 AM.",
  'You have hit your usage limit.',
  'You have exhausted your daily quota on this model.',
  'Usage limit reached for all Pro models.',
  'Quota exceeded for quota metric: generate_content_paid_tier_input_token_count',
  'Resource exhausted. Please try again later.',
  'Usage limit reached. Add a payment method to continue.',
  'Rate Limit Reached',
  '402 - Insufficient Balance',
  '429 - Rate Limit Reached',
  'Internal error: Payment Required: Insufficient USD or Diem balance to complete request.',
];

const NOT_STOPS = [
  '429',
  'API Error: 429',
  '429 Too Many Requests',
  '429 too many requests',
  'the tool returned a rate limit, try later',
  "You've used 85% of your session limit · resets 3:45pm",
  'Continuing automatically at 3:45pm · Esc to cancel',
  'MODEL_CAPACITY_EXHAUSTED',
  'The model is currently experiencing high demand.',
  '503 The model is overloaded',
  'function show() { return "You\'ve hit your limit" }',
  'expect(limitStatus).toBe("rejected")',
  'import { limit } from "./limit.ts"',
  'console.log("rate limit")',
];

describe('limit sentences', () => {
  it('matches each real sentence and ignores near misses', () => {
    for (const text of STOPS) expect(detectLimitMessage(text, now)?.kind, text).toBe('plan');
    for (const text of NOT_STOPS) expect(detectLimitMessage(text, now), text).toBeNull();
  });

  it('treats extra usage as a notice, not a stop that switches', () => {
    expect(detectLimitMessage("You're out of extra usage", now)).toMatchObject({ kind: 'extra' });
    expect(detectLimitMessage('out of extra usage', now)?.kind).toBe('extra');
    expect(detectLimitMessage('You are covered by extra usage for the rest of today', now)?.kind).toBe('extra');
  });

  it('keeps a plan sentence that sits beside a source line', () => {
    const text = 'function show() { return 1 }\nYou\'ve hit your weekly limit · resets 3pm';
    expect(detectLimitMessage(text, now)?.kind).toBe('plan');
  });

  it('a long answer that quotes a limit sentence is prose, not a refusal (IDX-1541)', () => {
    const answer = `Everything is merged.\n${'A line of the report about the work done tonight.\n'.repeat(20)}Status block reads: Usage limit reached.\nResets Fri 4 Dec 03:30.`;
    expect(answer.length).toBeGreaterThan(600);
    expect(detectLimitMessage(answer, now)).toBeNull();
    expect(detectLimitMessage('Usage limit reached.', now)?.kind).toBe('plan');
  });

  it('every simulator sentence detects, and the grok line is marked as not a stored spoken sentence', () => {
    for (const [key, line] of Object.entries(LIMIT_SIM_LINES)) {
      expect(detectLimitMessage(line.text, now)?.kind, key).toBe('plan');
    }
    expect(LIMIT_SIM_LINES.grok?.spoken).toBe(false);
    expect(LIMIT_SIM_LINES.claude?.spoken).toBe(true);
  });
});

describe('reset parsing', () => {
  it('reads the clocks the sentences state and does not invent one', () => {
    expect(parseLimitReset("You've hit your limit · resets 3pm", now)).toBe(new Date(2026, 0, 15, 15, 0, 0).getTime());
    expect(parseLimitReset("You've hit your weekly limit · resets 3:30pm (Asia/Calcutta)", now)).toBe(new Date(2026, 0, 15, 15, 30, 0).getTime());
    expect(parseLimitReset('Usage limit reached · limit resets 3:45pm', now)).toBe(new Date(2026, 0, 15, 15, 45, 0).getTime());
    expect(parseLimitReset("You've hit your weekly limit · resets Mon 12:00am", now)).toBe(new Date(2026, 0, 19, 0, 0, 0).getTime());
    expect(parseLimitReset("You've hit your session limit · resets in 2 seconds", now)).toBe(now + 2000);
    expect(parseLimitReset("You've hit your usage limit. Try again in 4 days 2 hours 46 minutes.", now)).toBe(now + (((4 * 24 + 2) * 60 + 46) * 60 * 1000));
    expect(parseLimitReset("try again at Aug 10, 2026, 5:59 AM", now)).toBe(new Date(2026, 7, 10, 5, 59, 0).getTime());
    expect(parseLimitReset('try again at Aug 7th, 2026 12:39 AM', now)).toBe(new Date(2026, 7, 7, 0, 39, 0).getTime());
    expect(parseLimitReset("You've hit your session limit", now)).toBeUndefined();
    expect(parseLimitReset('try again at Notamonth 99th, 2026, 5:59 AM', now)).toBeUndefined();
  });

  it('applies a numeric GMT offset and rolls a past clock to the next day', () => {
    const morning = Date.UTC(2026, 0, 15, 1, 0, 0);
    const later = Date.UTC(2026, 0, 15, 10, 0, 0);
    expect(parseLimitReset('Access resets at 3:57 AM GMT+1.', morning)).toBe(Date.UTC(2026, 0, 15, 2, 57));
    expect(parseLimitReset('Access resets at 3:57 AM GMT+1.', later)).toBe(Date.UTC(2026, 0, 16, 2, 57));
    const pastClock = new Date(2026, 0, 15, 16, 0, 0).getTime();
    expect(parseLimitReset('resets 3:30pm (Asia/Calcutta)', pastClock)).toBe(new Date(2026, 0, 16, 15, 30, 0).getTime());
  });

  it('does not arm a past absolute date or a reset more than eight days out', () => {
    const past = parseLimitReset('try again at Aug 10, 2020, 5:59 AM', now);
    expect(past).toBe(new Date(2020, 7, 10, 5, 59, 0).getTime());
    expect(usableReset(past, now)).toBeUndefined();
    expect(usableReset(now + LIMIT_CONTINUE.maxAheadMs + 60_000, now)).toBeUndefined();
    expect(usableReset(now + 60_000, now)).toBe(now + 60_000);
  });
});

const personal: LimitAccount = { id: 'personal', label: 'Personal', agent: 'claude', metered: false, antigravity: false };
const work: LimitAccount = { id: 'work', label: 'Work', agent: 'claude', metered: false, antigravity: false };
const api: LimitAccount = { id: 'api', label: 'API', agent: 'claude', metered: true, antigravity: false };
const gem: LimitAccount = { id: 'gem', label: 'Gem', agent: 'gemini', metered: false, antigravity: false };
const agy: LimitAccount = { id: 'agy', label: 'Agy', agent: 'antigravity', metered: false, antigravity: true };

function input(over: Partial<ResolveLimitInput> = {}): ResolveLimitInput {
  return {
    mode: 'auto', unattended: false, order: [], resetsAt: now + 3_600_000, now,
    currentProfileId: 'personal', currentAgent: 'claude', accounts: [personal, work, api, gem, agy], claimed: new Set(),
    ...over,
  };
}

describe('what happens next', () => {
  it('asks by default, and when the chat runs without asking', () => {
    expect(resolveLimitAction(input({ mode: 'ask' })).action).toBe('ask');
    expect(resolveLimitAction(input({ mode: 'ask' })).notes).toContain(LIMIT_CONTINUE_COPY.waitingForYou);
    const unattended = resolveLimitAction(input({ unattended: true, order: [{ kind: 'account', profileId: 'work' }] }));
    expect(unattended.action).toBe('ask');
    expect(unattended.notes[0]).toBe(LIMIT_CONTINUE_COPY.unattended);
  });

  it('waits on the same account when automatic and nothing else is listed', () => {
    const d = resolveLimitAction(input());
    expect(d.action).toBe('wait');
    expect(d.resetsAt).toBe(now + 3_600_000);
  });

  it('does not wait when the reset is unknown, and does not switch to a pay per use account', () => {
    const none = resolveLimitAction(input({ resetsAt: undefined }));
    expect(none.action).toBe('ask');
    expect(none.notes).toContain(LIMIT_CONTINUE_COPY.noTime);
    const metered = resolveLimitAction(input({ order: [{ kind: 'account', profileId: 'api' }, { kind: 'account', profileId: 'work' }] }));
    expect(metered).toMatchObject({ action: 'account', profileId: 'work' });
    expect(metered.notes).toContain(LIMIT_CONTINUE_COPY.payPerUse('API'));
    const onlyMetered = resolveLimitAction(input({ order: [{ kind: 'account', profileId: 'api' }], resetsAt: undefined }));
    expect(onlyMetered.action).toBe('ask');
    expect(onlyMetered.notes).toContain(LIMIT_CONTINUE_COPY.payPerUse('API'));
  });

  it('skips an account another chat already holds, and never picks Antigravity', () => {
    const held = resolveLimitAction(input({ order: [{ kind: 'account', profileId: 'work' }], claimed: new Set(['work']) }));
    expect(held.action).toBe('ask');
    expect(held.notes).toContain(LIMIT_CONTINUE_COPY.claimed('Work'));
    const anti = resolveLimitAction(input({
      currentProfileId: 'gem', currentAgent: 'gemini', order: [{ kind: 'account', profileId: 'agy' }], accounts: [gem, agy],
    }));
    expect(anti.action).toBe('ask');
    expect(anti.profileId).toBeUndefined();
  });

  it('hands the work to another agent when the order says so', () => {
    const d = resolveLimitAction(input({ order: [{ kind: 'agent', agent: 'gemini' }] }));
    expect(d).toMatchObject({ action: 'agent', agent: 'gemini', profileId: 'gem' });
  });

  it('the card sentence names the agent and the account', () => {
    expect(LIMIT_CONTINUE_COPY.cardTitle('Claude', 'Personal', '3:30pm')).toBe('Claude Personal hit its limit · resets 3:30pm');
    expect(LIMIT_CONTINUE_COPY.cardTitle('Gemini', 'Gem')).toBe('Gemini Gem hit its limit');
    // IDX-1499: a default account named like its agent is said once ("Gemini Gemini hit its limit" on the live card).
    for (const [agent, label] of [['Gemini', 'Gemini'], ['Grok', 'Grok'], ['Cursor', 'Cursor'], ['Cursor', 'cursor']]) {
      expect(LIMIT_CONTINUE_COPY.cardTitle(agent!, label!, undefined, true)).toBe(`${label} hit its limit · reset time not reported`);
    }
    expect(LIMIT_CONTINUE_COPY.cardTitle('Cursor', 'Cursor (your setup)')).toBe('Cursor (your setup) hit its limit');
    expect(LIMIT_CONTINUE_COPY.cardTitle('Cursor', 'Cursor account')).toBe('Cursor account hit its limit');
    expect(LIMIT_CONTINUE_COPY.cardTitle('Claude', 'Claude account 2')).toBe('Claude account 2 hit its limit');
    // a label that only shares letters with the agent keeps both words
    expect(LIMIT_CONTINUE_COPY.cardTitle('Grok', 'Grokker')).toBe('Grok Grokker hit its limit');
    expect(agentAccountName('Gemini', '')).toBe('Gemini');
    // IDX-1502: the model picker joins with a dot; the default account is still said once.
    expect(agentAccountName('Gemini', 'Gemini', ' · ')).toBe('Gemini');
    expect(agentAccountName('Gemini', 'Work', ' · ')).toBe('Gemini · Work');
    expect(LIMIT_CONTINUE.help.length).toBeLessThanOrEqual(80);
    expect(LIMIT_CONTINUE.help.endsWith('.')).toBe(true);
    expect(LIMIT_CONTINUE.ask.length).toBeLessThanOrEqual(14);
    expect(LIMIT_CONTINUE.auto.length).toBeLessThanOrEqual(14);
    expect(limitWhenLabel(new Date(2026, 0, 15, 15, 30, 0).getTime())).toBe('3:30pm');
  });
});
