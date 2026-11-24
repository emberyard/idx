import { describe, expect, it } from 'vitest';
import { sameRow } from './TranscriptRow';
import type { TimelineItem } from './timeline';

const user = (over: Record<string, unknown>): TimelineItem => ({ kind: 'user', id: 'u', text: 'hi', images: [], queued: true, ...over } as TimelineItem);
const text = (timeShown?: true): TimelineItem => ({ kind: 'text', id: 't', text: 'a', streaming: false, answer: { markdown: 'a', promptId: 'p', ...(timeShown ? { timeShown } : {}) } });

describe('sameRow', () => {
  it('a queue move is a different row', () => {
    expect(sameRow(user({ heldBy: 'host', queuePosition: 0 }), user({ heldBy: 'cli', queuedAs: 'now', queuePosition: 2 }))).toBe(false);
    expect(sameRow(user({ note: 'kept', noteTone: 'warning' }), user({ note: 'sent', held: true }))).toBe(false);
  });
  it('a footer that drops its clock is a different row', () => {
    expect(sameRow(text(), text(true))).toBe(false);
  });
});
