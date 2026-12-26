import { describe, expect, it } from 'vitest';
import { WIDGETS } from '../src/kit.ts';
import { AMBER_USES, CARD_TREATMENT, RISK_STRIPE, HOLD_ALLOW, RED_USES, RISK_RULE, STATUS_FROM_SESSION, STATUS_IDS, STATUS_RULE, statusIdForSession, statusUsesRed } from '../src/statusColour.ts';

describe('IDX-1218 status and risk colour', () => {
  it('red is failed only among the five statuses, and stopped is ink', () => {
    expect(STATUS_IDS.filter(statusUsesRed)).toEqual(['failed']);
    expect(STATUS_RULE.stopped.hue).toBe('neutral');
    expect(STATUS_RULE.waiting.hue).toBe('attn');
    expect(STATUS_RULE.running.hue).toBe('neutral');
    expect(STATUS_RULE.failed.icon).toBe('x');
    expect(STATUS_RULE.waiting.icon).toBe('triangle');
  });

  it('risk intensity is low ink, medium amber, high red', () => {
    expect(RISK_RULE.low.hue).toBe('neutral');
    expect(RISK_RULE.medium.hue).toBe('attn');
    expect(RISK_RULE.high.hue).toBe('danger');
    expect(RED_USES).toEqual(['destructive-action', 'failed-result', 'runs-without-asking']);
    expect(AMBER_USES).toEqual(['waiting-on-you', 'medium-risk']);
  });

  it('hold to allow is the neutral primary, and a card carries a risk stripe in the risk colour', () => {
    expect(HOLD_ALLOW).toEqual({ variant: 'primary', hue: 'neutral', fillClass: 'bg-primary-pressed' }); // ticket 2047: the ink button's own pressed step
    expect(CARD_TREATMENT.rail).toBe('risk');
    // The stripe follows the risk table: Low is ink (never green), Medium amber, High red; a question or form waits on you (amber).
    expect(RISK_STRIPE).toEqual({ low: 'muted-foreground', medium: 'attn', high: 'danger', ask: 'attn' });
  });

  it('the shared chip tones follow the same hues', () => {
    expect(WIDGETS.statusChip.tone.needs_you).toBe(STATUS_RULE.waiting.hue);
    expect(WIDGETS.statusChip.tone.running).toBe(STATUS_RULE.running.hue);
    expect(WIDGETS.statusChip.tone.failed).toBe(STATUS_RULE.failed.hue);
    expect(WIDGETS.statusChip.tone.done).toBe(STATUS_RULE.done.hue);
    expect(WIDGETS.statusChip.glyph.failed).toBe(STATUS_RULE.failed.icon);
    expect(WIDGETS.statusGlyph.stopped.tone).toBe('neutral');
    expect(WIDGETS.riskChip.tone.safe).toBe('quiet');
    expect(WIDGETS.riskChip.tone.caution).toBe('attn');
    expect(WIDGETS.riskChip.tone.serious).toBe('danger');
    expect(STATUS_FROM_SESSION.error).toBe('failed');
    expect(STATUS_FROM_SESSION.idle).toBe('stopped');
    expect(statusIdForSession('error', true)).toBe('stopped');
    expect(statusIdForSession('error', false)).toBe('failed');
    expect(STATUS_RULE.stopped.hue).not.toBe('danger');
    expect(HOLD_ALLOW.fillClass).toBe('bg-primary-pressed');
  });
});
