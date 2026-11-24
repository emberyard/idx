import { describe, expect, it } from 'vitest';
import { usageLimitLabel } from './config.js';

// IDX-1403: a vendor's quota id never reaches the screen raw ("claude And Gpt Models", "cursor Models").
describe('usageLimitLabel for per-group windows', () => {
  it("names Antigravity's weekly model group in plain words and says it is weekly", () => {
    const l = usageLimitLabel('claude_and_gpt_models_weekly');
    expect(l.role).toBe('weekly');
    expect(l.label).toBe('Weekly limit · Claude and GPT Models');
    expect(l.short).toBe('Claude and GPT Models');
  });
  it("keeps Cursor's pool names and never calls its billing-cycle pools weekly", () => {
    expect(usageLimitLabel('cursor_models_weekly').label).toBe('Cursor Models');
    expect(usageLimitLabel('other_models_weekly').label).toBe('Other Models');
    expect(usageLimitLabel('plan_weekly').label).toBe('Plan');
  });
});
