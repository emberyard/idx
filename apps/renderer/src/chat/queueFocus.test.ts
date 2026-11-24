import { describe, expect, it } from 'vitest';
import { queuedHandle } from './TranscriptRow';

describe('queued reorder focus', () => {
  it('lands on this chat’s handle, not another chat’s row at the same place', () => {
    document.body.innerHTML = `
      <div data-queued data-queued-session="other" data-queue-pos="0"><button data-queue-handle id="other"></button></div>
      <div data-queued data-queued-session="s1" data-queue-pos="0"><button data-queue-handle id="mine"></button></div>
    `;
    queuedHandle('s1', 0)?.focus();
    expect(document.activeElement?.id).toBe('mine');
    document.body.innerHTML = '';
  });
});
