import { HOLD_ALLOW, RISK_RULE, STATUS_RULE } from '@idx/tokens';
import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { SERIOUS_APPROVAL } from '@idx/protocol/config-approval-card';
import { HOME_PAGE } from '@idx/protocol/config-home';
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

  it('Hold to allow is the one primary (the steel-blue accent, ticket 1259), never red', () => {
    render(<HoldAllow armed={() => true} onDone={() => undefined} />);
    const btn = screen.getByTestId('approval-hold');
    expect(HOLD_ALLOW.variant).toBe('primary');
    expect(btn.className).toMatch(/bg-accent-solid/);
    expect(btn.className).not.toMatch(/danger/);
    expect(btn.querySelector('[aria-hidden]')?.className).toContain(HOLD_ALLOW.fillClass);
    expect(STATUS_RULE.stopped.hue).not.toBe('danger');
    expect(STATUS_RULE.failed.hue).toBe('danger');
  });

  it('the hold caption states the real hold time', () => {
    expect(SERIOUS_APPROVAL.holdMs).toBe(1200);
    expect(SERIOUS_APPROVAL.copy.holdDuration(SERIOUS_APPROVAL.holdMs)).toBe('Hold 1.2 s');
    expect(SERIOUS_APPROVAL.copy.holdDuration(1000)).toBe('Hold 1 s');
  });

  it('one word for a busy chat: the status table says the same as Home', () => {
    expect(STATUS_RULE.running.label).toBe(HOME_PAGE.copy.columns.working);
  });
});
