import { describe, expect, it } from 'vitest';
import type { Message } from '@idx/protocol/schemas';
import { alreadyDelivered, mergeSnapshot } from '../src/chatSync.ts';
import { stackAnswers } from '../src/answerLayout.ts';

const m = (id: string, ts: number, role: 'user' | 'assistant' = 'user', text = id): Message => ({ id, sessionId: 's', role, parts: [{ type: 'text', text }], ts } as Message);

describe('IDX-1592 reload after a drop', () => {
  it('keeps a message that arrived while the snapshot was loading, once', () => {
    const merged = mergeSnapshot([m('a', 1), m('b', 2), m('c', 5, 'assistant')], [m('a', 1), m('b', 2)]);
    expect(merged.map((x) => x.id)).toEqual(['a', 'b', 'c']);
  });
  it('a message the snapshot dropped that is older stays removed; a snapshot with it does not double it', () => {
    expect(mergeSnapshot([m('a', 1), m('gone', 2), m('b', 3)], [m('a', 1), m('b', 3)]).map((x) => x.id)).toEqual(['a', 'b']);
    expect(mergeSnapshot([m('a', 1), m('b', 3)], [m('a', 1), m('b', 3)])).toHaveLength(2);
  });
  it('an empty phone takes the snapshot as is', () => {
    expect(mergeSnapshot([], [m('a', 1)]).map((x) => x.id)).toEqual(['a']);
  });
  it('a send that reached the Mac before the drop is not sent twice', () => {
    expect(alreadyDelivered([m('u', 100)], 'u', 90)).toBe(true);
    expect(alreadyDelivered([m('u', 50)], 'u', 90)).toBe(false);
    expect(alreadyDelivered([m('x', 100, 'assistant', 'u')], 'u', 90)).toBe(false);
    expect(alreadyDelivered([m('u', 100)], '   ', 90)).toBe(false);
  });
});

describe('IDX-1592 answer buttons keep their whole label', () => {
  const fit = (o: object) => ({ width: 358, labels: ['Deny', 'Allow'], fontScale: 1, gap: 8, pad: 16, ...o });
  it('side by side when both fit', () => { expect(stackAnswers(fit({}))).toBe(false); });
  it('stacked on a narrow screen with a long label', () => { expect(stackAnswers(fit({ width: 250, labels: ['Skip', 'Send answer'], fontScale: 1.3 }))).toBe(true); });
  it('stacked at a large text size', () => { expect(stackAnswers(fit({ labels: ['Skip', 'Send answer'], fontScale: 2.2 }))).toBe(true); });
  it('one button or an unmeasured width never stacks', () => {
    expect(stackAnswers(fit({ labels: ['Allow'] }))).toBe(false);
    expect(stackAnswers(fit({ width: 0 }))).toBe(false);
  });
});
