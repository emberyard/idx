import { HOLD_ALLOW, RISK_RULE, STATUS_RULE } from '@idx/tokens';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { HoldAllow } from '../chat/HoldAllow';
import { RiskChipView } from './CardFrame';

/** IDX-1218: the card and the hold button follow the token table, not a local colour. */
describe('IDX-1218 risk chip and hold', () => {
  it('risk text follows the intensity table', () => {
    const { rerender } = render(<RiskChipView tier="low" />);
    expect(screen.getByTestId('approval-risk').className).toContain(`text-${RISK_RULE.low.ink}`);
    expect(screen.getByTestId('approval-risk').className).not.toMatch(/danger|attn/);
    rerender(<RiskChipView tier="medium" />);
    expect(screen.getByTestId('approval-risk').className).toContain(`text-${RISK_RULE.medium.ink}`);
    expect(screen.getByTestId('approval-risk')).toHaveAttribute('data-risk-icon', RISK_RULE.medium.icon);
    rerender(<RiskChipView tier="high" />);
    expect(screen.getByTestId('approval-risk').className).toContain(`text-${RISK_RULE.high.ink}`);
  });

  it('Hold to allow is the neutral primary', () => {
    render(<HoldAllow armed={() => true} onDone={() => undefined} />);
    const btn = screen.getByTestId('approval-hold');
    expect(HOLD_ALLOW.variant).toBe('primary');
    expect(btn.className).toMatch(/bg-primary/);
    expect(btn.className).not.toMatch(/danger/);
    expect(btn.querySelector('[aria-hidden]')?.className).toContain(HOLD_ALLOW.fillClass);
    expect(STATUS_RULE.stopped.hue).not.toBe('danger');
    expect(STATUS_RULE.failed.hue).toBe('danger');
  });
});
