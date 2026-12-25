import { expect, it } from 'vitest';
import { makeMessage, textPart } from '../test/fixtures';
import { HISTORY_IDLE, historySig, historyStep, keyIntent, mergeHistory, promptHistory } from './logic';

const k = (key: string, o: Partial<{ shiftKey: boolean; metaKey: boolean; isComposing: boolean }> = {}) => ({ key, shiftKey: false, metaKey: false, isComposing: false, ...o });
const ctx = (o: Partial<Parameters<typeof keyIntent>[1]> = {}) => ({ working: false, menuOpen: false, caretAtStart: false, caretAtEnd: true, empty: false, browsingHistory: false, ...o });

it('maps Enter by turn state', () => {
  expect(keyIntent(k('Enter'), ctx())).toBe('send');
  expect(keyIntent(k('Enter', { shiftKey: true }), ctx())).toBe('none');
  expect(keyIntent(k('Enter'), ctx({ working: true }))).toBe('queue');
  expect(keyIntent(k('Enter', { metaKey: true }), ctx({ working: true }))).toBe('redirect');
  expect(keyIntent(k('Enter', { isComposing: true }), ctx())).toBe('none');
  expect(keyIntent(k('Enter'), ctx({ menuOpen: true }))).toBe('none');
});
it('walks prompt history with ↑/↓', () => {
  expect(keyIntent(k('ArrowUp'), ctx({ empty: true, caretAtStart: true }))).toBe('history-prev');
  expect(keyIntent(k('ArrowUp'), ctx({ caretAtStart: true }))).toBe('none');
  const prompts = ['one', 'two'];
  let r = historyStep(HISTORY_IDLE, 'prev', prompts, 'draft');
  expect(r.text).toBe('two');
  r = historyStep(r.state, 'prev', prompts, r.text);
  expect(r.text).toBe('one');
  r = historyStep(r.state, 'next', prompts, r.text);
  expect(r.text).toBe('two');
  r = historyStep(r.state, 'next', prompts, r.text);
  expect(r).toEqual({ state: HISTORY_IDLE, text: 'draft' });
});
it('historySig ignores assistant token growth', () => {
  const user = makeMessage({ id: 'u', role: 'user', parts: [textPart('a')] });
  const short = makeMessage({ id: 'a', role: 'assistant', parts: [textPart('x')] });
  const long = makeMessage({ id: 'a', role: 'assistant', parts: [textPart('x'.repeat(4000))] });
  expect(historySig([user, short])).toBe(historySig([user, long]));
  expect(historySig([user, short])).not.toBe(historySig([user, long, makeMessage({ id: 'u2', role: 'user', parts: [textPart('b')] })]));
});
it('derives history from user messages', () => {
  const msgs = [makeMessage({ role: 'user', parts: [textPart('a')] }), makeMessage({ role: 'assistant', parts: [textPart('x')] }), makeMessage({ role: 'user', parts: [textPart('b')] })];
  expect(promptHistory(msgs, 10)).toEqual(['a', 'b']);
});

it('IDX-350 mergeHistory: project prompts (newest first) go under this chat\'s own (oldest first); a repeated prompt keeps its latest place; capped', () => {
  expect(mergeHistory(['p3', 'p2', 'p1'], ['c1', 'p2', 'c2'], 10)).toEqual(['p1', 'p3', 'c1', 'p2', 'c2']);
  expect(mergeHistory([], ['a'], 10)).toEqual(['a']);
  expect(mergeHistory(['x', 'y', 'z'], [], 2)).toEqual(['y', 'x']);
});

it('ticket 350: while browsing history, ↑ steps from the first visual row and ↓ from the last (one press per prompt, like the CLI)', () => {
  const ctx = { working: false, menuOpen: false, caretAtStart: false, caretAtEnd: false, empty: false, browsingHistory: true };
  expect(keyIntent(k('ArrowUp'), ctx)).toBe('none'); // caret mid-text, no row info: moves the caret
  expect(keyIntent(k('ArrowUp'), { ...ctx, firstRow: true })).toBe('history-prev');
  expect(keyIntent(k('ArrowDown'), { ...ctx, lastRow: true })).toBe('history-next');
  expect(keyIntent(k('ArrowUp'), { ...ctx, firstRow: false })).toBe('none');
  expect(keyIntent(k('ArrowUp'), { ...ctx, firstRow: true, browsingHistory: false })).toBe('none'); // typed text: ↑ only moves the caret
});

it('keeps the place when older prompts arrive while walking (ticket 1989)', () => {
  let r = historyStep(HISTORY_IDLE, 'prev', ['mine 1', 'mine 2'], '');
  r = historyStep(r.state, 'prev', ['older', 'mine 1', 'mine 2'], r.text);
  expect(r.text).toBe('mine 1');
  r = historyStep(r.state, 'prev', ['older', 'mine 1', 'mine 2'], r.text);
  expect(r.text).toBe('older');
});
