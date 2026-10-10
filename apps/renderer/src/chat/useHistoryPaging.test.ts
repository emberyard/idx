import { describe, expect, it } from 'vitest';
import { makeMessage, textPart } from '../test/fixtures';
import { isPrependOnly } from './useHistoryPaging';

const m = (id: string, ts: number) => makeMessage({ id, role: 'assistant', parts: [textPart(id)], ts });
describe('isPrependOnly', () => {
  const page = [m('c', 3), m('d', 4)];
  it('an older page added at the top is a prepend only', () => {
    expect(isPrependOnly(page, [m('a', 1), m('b', 2), ...page])).toBe(true);
  });
  it('new output at the bottom is not', () => {
    expect(isPrependOnly(page, [...page, m('e', 5)])).toBe(false);
    expect(isPrependOnly(page, [m('a', 1), ...page, m('e', 5)])).toBe(false);
  });
  it('a streamed update of the last message is not', () => {
    expect(isPrependOnly(page, [page[0]!, { ...page[1]!, parts: [textPart('dd')] }])).toBe(false);
  });
  it('first load (from empty) is not', () => {
    expect(isPrependOnly([], page)).toBe(false);
  });
});
