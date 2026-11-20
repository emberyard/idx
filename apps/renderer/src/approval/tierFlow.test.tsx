import { act, fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { APPROVALS } from '#config';
import { useTierFlow } from './useAnswerFlow';
import type { RiskTier } from './riskWord';

/** IDX-1196: the same friction as an approval card, for an action that is not a tool request. */

function Probe({ tier, run }: { tier: RiskTier; run: () => Promise<unknown> }) {
  const f = useTierFlow(tier, run, (e) => `boom:${e instanceof Error ? e.message : String(e)}`);
  return (
    <div>
      <span data-testid="state">{f.state}</span>
      <span data-testid="err">{f.error ?? ''}</span>
      <button type="button" data-testid="press" onClick={() => f.press('pointer')}>press</button>
      <button type="button" data-testid="key" onClick={() => f.press('key')}>key</button>
      <button type="button" data-testid="hold" onClick={() => f.holdDone()}>hold</button>
      <button type="button" data-testid="cancel" onClick={() => f.cancel()}>cancel</button>
    </div>
  );
}

describe('useTierFlow', () => {
  it('a low action runs once for two presses in one turn, and a failure can be cancelled and run again', async () => {
    let reject = true;
    const run = vi.fn(() => (reject ? Promise.reject(new Error('offline')) : Promise.resolve()));
    render(<Probe tier="low" run={run} />);
    const press = screen.getByTestId('press');
    act(() => {
      press.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      press.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    expect(run).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('state')).toHaveTextContent('busy');
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByTestId('state')).toHaveTextContent('failed');
    expect(screen.getByTestId('err')).toHaveTextContent('boom:offline');
    fireEvent.click(screen.getByTestId('cancel'));
    expect(screen.getByTestId('state')).toHaveTextContent('idle');
    reject = false;
    fireEvent.click(press);
    await act(async () => { await Promise.resolve(); });
    expect(run).toHaveBeenCalledTimes(2);
    expect(screen.getByTestId('state')).toHaveTextContent('done');
  });

  it('a medium key before the arm wait does not run; a pointer confirms at once', () => {
    vi.useFakeTimers();
    try {
      const run = vi.fn(() => Promise.resolve());
      const { unmount } = render(<Probe tier="medium" run={run} />);
      fireEvent.click(screen.getByTestId('press'));
      expect(screen.getByTestId('state')).toHaveTextContent('confirm');
      fireEvent.click(screen.getByTestId('key'));
      expect(run).not.toHaveBeenCalled();
      act(() => { vi.advanceTimersByTime(APPROVALS.armMs); });
      fireEvent.click(screen.getByTestId('key'));
      expect(run).toHaveBeenCalledTimes(1);
      unmount();

      const again = vi.fn(() => Promise.resolve());
      render(<Probe tier="medium" run={again} />);
      fireEvent.click(screen.getByTestId('press'));
      fireEvent.click(screen.getByTestId('press'));
      expect(again).toHaveBeenCalledTimes(1);
    } finally { vi.useRealTimers(); }
  });

  it('a high action never runs from a press; the hold runs it once, and a hold at rest does not', async () => {
    let resolve: (v?: unknown) => void = () => {};
    const run = vi.fn(() => new Promise((r) => { resolve = r; }));
    const { unmount } = render(<Probe tier="high" run={run} />);
    fireEvent.click(screen.getByTestId('press'));
    fireEvent.click(screen.getByTestId('press'));
    expect(screen.getByTestId('state')).toHaveTextContent('review');
    expect(run).not.toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('hold'));
    fireEvent.click(screen.getByTestId('hold'));
    expect(run).toHaveBeenCalledTimes(1);
    unmount();
    await act(async () => { resolve(); });

    const idle = vi.fn(() => Promise.resolve());
    render(<Probe tier="high" run={idle} />);
    fireEvent.click(screen.getByTestId('hold'));
    expect(idle).not.toHaveBeenCalled();
    expect(screen.getByTestId('state')).toHaveTextContent('idle');
  });
});
