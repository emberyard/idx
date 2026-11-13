import { describe, expect, it, jest } from '@jest/globals';
import { applyDockChange, dockInsetPlan, DOCK_GAP_PT, endOffset, shortOfEnd } from '../src/screens/ChatV2';

describe('chat dock inset', () => {
  it('a dock height change insets the list by the gap and scrolls to the end', () => {
    const list = { scrollToEnd: jest.fn() };
    expect(dockInsetPlan(0, 0, true)).toEqual({ paddingBottom: DOCK_GAP_PT, scrollToEnd: false });
    const next = applyDockChange(list, true, 88, 0);
    expect(next).toBe(88);
    expect(dockInsetPlan(88, 0, true).paddingBottom).toBe(12);
    expect(list.scrollToEnd).toHaveBeenCalledTimes(1);
    expect(list.scrollToEnd).toHaveBeenCalledWith({ animated: false });
    applyDockChange(list, true, 140, 88);
    expect(list.scrollToEnd).toHaveBeenCalledTimes(2);
    applyDockChange(list, true, 140, 140);
    expect(list.scrollToEnd).toHaveBeenCalledTimes(2);
    applyDockChange(list, false, 200, 140);
    expect(list.scrollToEnd).toHaveBeenCalledTimes(2);
  });

  it('pins from content size, not only a dock height change', () => {
    expect(endOffset(1800, 700)).toBe(1100);
    expect(endOffset(400, 700)).toBe(0);
    expect(shortOfEnd(1800, 700, 1080)).toBe(true);
    expect(shortOfEnd(1800, 700, 1100)).toBe(false);
    expect(shortOfEnd(1800, 700, 1099)).toBe(false);
    expect(shortOfEnd(0, 700, 0)).toBe(false);
  });
});
