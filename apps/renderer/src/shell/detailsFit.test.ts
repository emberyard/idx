import { describe, expect, it } from 'vitest';
import { LAYOUT, PANES } from '#config';
import { detailsFit, detailsRoom, panePlacement } from './layout';

// ticket 1403: a wider Details never hides the chat. The review's case: 1440 wide, a 268 px sidebar, panes open.
describe('detailsRoom / detailsFit', () => {
  it('the room beside the chat is the window minus the sidebar, the chat minimum and the smallest pane area', () => {
    expect(detailsRoom(1440, 268, true)).toBe(1440 - 268 - PANES.chatMin - LAYOUT.rightPanel.min);
    expect(detailsRoom(1440, 268, false)).toBe(1440 - 268 - PANES.chatMin);
  });
  it('a dragged width past the room is drawn at the room, so the panes stay docked beside the chat', () => {
    const room = detailsRoom(1440, 268, true);
    const w = detailsFit(PANES.detailsMax, room);
    expect(w).toBe(Math.max(PANES.detailsWidth, room));
    expect(panePlacement(1440, 268, true, true, w)).toBe(panePlacement(1440, 268, true, true, PANES.detailsWidth));
  });
  it('a wide window draws the dragged width', () => {
    expect(detailsFit(460, detailsRoom(2576, 268, true))).toBe(460);
  });
  it('a narrow window never draws Details under the default, so placement is what it was with the fixed column', () => {
    expect(detailsFit(PANES.detailsMax, 100)).toBe(PANES.detailsWidth);
    expect(detailsFit(PANES.detailsMin, 100)).toBe(PANES.detailsMin);
  });
});
