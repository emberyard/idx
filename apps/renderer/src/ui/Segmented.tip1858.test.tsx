import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Segmented } from './Segmented';

/** ticket 1858: a banner's choice row sits under the banner title; its hint must open below the row, never over the title above it. */
const rect = (top: number, h: number, w: number): DOMRect => ({ top, bottom: top + h, left: 200, right: 200 + w, width: w, height: h, x: 200, y: top, toJSON: () => ({}) } as DOMRect);

describe('Segmented hint side', () => {
  beforeEach(() => {
    vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'tooltip' ? rect(0, 30, 160) : rect(300, 24, 80);
    });
  });
  afterEach(() => { vi.restoreAllMocks(); });

  const topOf = async (tipSide?: 'top' | 'bottom'): Promise<number> => {
    render(<Segmented label="when" value={null} onValueChange={() => undefined} {...(tipSide ? { tipSide } : {})}
      options={[{ value: 'a', label: 'Continue', disabled: true, hint: 'Reset time not reported' }, { value: 'b', label: 'Tell me' }]} />);
    const seg = screen.getAllByRole('radio')[0]!;
    await act(async () => { fireEvent.pointerEnter(seg); await new Promise((r) => setTimeout(r, 900)); });
    const tip = await screen.findByRole('tooltip');
    return parseFloat(tip.style.top);
  };

  it('opens above by default and below the control with tipSide bottom', async () => {
    const above = await topOf();
    expect(above).toBeLessThan(300);
  });
  it('tipSide bottom clears the control (below its bottom edge)', async () => {
    const below = await topOf('bottom');
    expect(below).toBeGreaterThanOrEqual(324);
  });
});
