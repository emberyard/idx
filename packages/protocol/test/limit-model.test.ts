import { describe, expect, it } from 'vitest';
import { LIMIT_SIM_LINES, detectLimitMessage, modelLimitOf, modelLimitOfNotice, modelScopeKey, parseLimitReset } from '../src/config-limit-continue.js';

// ticket 1661: measured 5 Dec 2026: the CLI answered with this exact sentence while the account's all-models window had room.
const FABLE = "You've hit your Fable limit · resets Dec 11 at 3:30am (Asia/Calcutta). Switch to another model, or manage usage credits at https://claude.ai/settings/usage?from=cc_cli_limit_message, to continue.";
const now = new Date(2026, 11, 5, 4, 23).getTime();

describe('ticket 1661: a cap on one model', () => {
  it('the Fable sentence is a plan stop that names the model and its reset', () => {
    const hit = detectLimitMessage(FABLE, now);
    expect(hit).toMatchObject({ kind: 'plan', model: 'Fable' });
    expect(hit?.resetsAt).toBe(new Date(2026, 11, 11, 3, 30).getTime());
  });
  it('any model name counts, in both wordings', () => {
    for (const name of ['Fable', 'Opus', 'Sonnet', 'Haiku', 'Mythos', 'Opus 4']) {
      expect(modelLimitOf(`You've hit your ${name} limit`)).toBe(name);
      expect(detectLimitMessage(`You've hit your ${name} limit · resets 3:30pm`, now)).toMatchObject({ kind: 'plan', model: name });
    }
    expect(modelLimitOf('weekly Mythos limit reached')).toBe('Mythos');
    expect(detectLimitMessage('Weekly Opus limit reached · resets Mon 12:00am', now)).toMatchObject({ kind: 'plan', model: 'Opus' });
    expect(modelScopeKey('Opus 4')).toBe('opus');
  });
  it('a whole-account window is not a model', () => {
    for (const t of ["You've hit your weekly limit", "You've hit your session limit", "You've hit your usage limit.", "You've hit your individual spend limit", '5-hour limit reached', 'Usage limit reached · weekly limit']) {
      expect(modelLimitOf(t)).toBeUndefined();
      expect(detectLimitMessage(t, now)?.model).toBeUndefined();
    }
  });
  it('prose that only talks about a model limit is not a refusal', () => {
    expect(detectLimitMessage('The Fable limit resets once a week, so plan your longer jobs around it.', now)).toBeNull();
    expect(detectLimitMessage(`Here is what the error looks like:\n${FABLE}\n${'More explanation about limits. '.repeat(30)}`, now)).toBeNull();
    expect(detectLimitMessage('const msg = "You\'ve hit your Fable limit"; // limitStatus', now)).toBeNull();
  });
  it('reads the model back from a stored notice (sentence or title)', () => {
    expect(modelLimitOfNotice('Fable limit reached', undefined)).toBe('Fable');
    expect(modelLimitOfNotice('Usage limit reached', FABLE)).toBe('Fable');
    expect(modelLimitOfNotice('Usage limit reached', 'Usage limit reached')).toBeUndefined();
    expect(modelLimitOfNotice('Weekly limit reached')).toBeUndefined();
  });
  it('the date-and-clock reset', () => {
    expect(parseLimitReset('resets Dec 11 at 3:30am (Asia/Calcutta)', now)).toBe(new Date(2026, 11, 11, 3, 30).getTime());
    expect(parseLimitReset('resets Jan 2 at 12am', now)).toBe(new Date(2027, 0, 2, 0, 0).getTime());
  });
  it('the simulated agent has the Fable line', () => {
    expect(detectLimitMessage(LIMIT_SIM_LINES['claude fable']!.text, now)?.model).toBe('Fable');
  });
});
