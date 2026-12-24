import { describe, expect, it, beforeEach } from 'vitest';
import { dropSlot, putSlot, showSlot, slotAt, slotWinner, useSlotStore } from './slotStore';

const winner = () => slotWinner(useSlotStore.getState().chats.c ?? {}, useSlotStore.getState().picked.c);

beforeEach(() => useSlotStore.setState({ chats: {}, picked: {} }));

describe('the one slot above the message box', () => {
  it('draws the best rank, the first registered among equals, and drops nothing', () => {
    putSlot('c', 'limit', { at: slotAt('blocker', 4), line: 'Plan limit reached' });
    putSlot('c', 'ask1', { at: slotAt('request'), line: 'Approval waiting' });
    putSlot('c', 'ask2', { at: slotAt('request'), line: 'Approval waiting' });
    expect(winner()).toBe('ask1');
    putSlot('c', 'rewind', { at: slotAt('opened', 1), line: 'Rewind' });
    expect(winner()).toBe('rewind');
    expect(Object.keys(useSlotStore.getState().chats.c!)).toHaveLength(4);
    dropSlot('c', 'rewind');
    expect(winner()).toBe('ask1');
  });
  it('Show brings a loser forward until something better arrives or it leaves', () => {
    putSlot('c', 'ask', { at: slotAt('request'), line: 'Approval waiting' });
    putSlot('c', 'limit', { at: slotAt('blocker'), line: 'Plan limit reached' });
    showSlot('c', 'limit');
    expect(winner()).toBe('limit');
    putSlot('c', 'idle', { at: slotAt('quiet'), line: 'Idle 2h' });
    expect(winner()).toBe('limit');
    putSlot('c', 'side', { at: slotAt('opened'), line: 'Side question' });
    expect(winner()).toBe('side');
    showSlot('c', 'limit');
    dropSlot('c', 'limit');
    expect(winner()).toBe('side');
  });
});
