import { describe, expect, it, jest } from '@jest/globals';
import { applyDockChange, dockInsetPlan, DOCK_GAP_PT } from '../src/screens/ChatV2';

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
});
