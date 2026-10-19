import { describe, expect, it } from 'vitest';
import { PERMISSION_MODES } from '#config';
import { nextMode } from './modeCycle';

const all = PERMISSION_MODES.map((m) => m.id);
describe('ticket 351 nextMode (Shift+Tab)', () => {
  it('Ask first, Accept edits, Plan only, and round again', () => {
    expect(nextMode('ask', all)).toBe('accept-edits');
    expect(nextMode('accept-edits', all)).toBe('plan');
    expect(nextMode('plan', all)).toBe('ask');
  });
  it('Auto, Don\'t ask and Bypass step back to Ask first, never to another risky mode', () => {
    for (const m of ['auto', 'dont-ask', 'bypass'] as const) expect(nextMode(m, all)).toBe('ask');
  });
  it('skips modes the agent lacks; nothing to switch to gives null', () => {
    expect(nextMode('ask', ['ask', 'plan'])).toBe('plan');
    expect(nextMode('ask', ['ask'])).toBeNull();
    expect(nextMode('ask', ['auto'])).toBeNull();
  });
});
