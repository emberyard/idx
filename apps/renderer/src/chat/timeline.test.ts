import type { Part } from '../host/rpc';
import { expect, it } from 'vitest';
import { makeMessage, textPart } from '../test/fixtures';
import { buildTimeline } from './timeline';

const tool = (id: string): Part => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } });
const result = (id: string): Part => ({ type: 'tool_result', id, output: 'a.txt', isError: false });

it('folds tool calls, thinking and interim notes into one work item before the final prose', () => {
  const items = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('add farewell'), { type: 'image', path: '/s.png' }], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'thinking', text: 'hmm' }, textPart('Looking.'), tool('t1')], ts: 2 }),
    makeMessage({ id: 'r1', role: 'user', parts: [result('t1')], ts: 3 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('Done.'), { type: 'worked', durationMs: 192_000, toolCount: 1 }, { type: 'files_changed', files: [{ path: 'greet.js', add: 4, del: 0 }] }], ts: 4 }),
  ], false);
  expect(items.map((i) => i.kind)).toEqual(['user', 'work', 'text', 'files']);
  const user = items[0]!;
  expect(user.kind === 'user' && user.images).toEqual(['/s.png']);
  const work = items[1]!;
  if (work.kind !== 'work') throw new Error('expected work');
  expect(work.durationMs).toBe(192_000);
  expect(work.entries.map((e) => e.kind)).toEqual(['thinking', 'note', 'tool']);
  const call = work.entries[2]!;
  expect(call.kind === 'tool' && call.call.output).toBe('a.txt');
});

it('marks a live turn and its trailing text as streaming', () => {
  const items = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 10 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('Partial ans')], ts: 11 }),
  ], true);
  expect(items.map((i) => i.kind)).toEqual(['user', 'work', 'text']);
  const w = items[1]!;
  expect(w.kind === 'work' && w.live && w.startedAt).toBe(10);
  const t = items[2]!;
  expect(t.kind === 'text' && t.streaming).toBe(true);
});

it('marks the last prose of a finished turn as its answer (markdown + the prompt it answers)', () => {
  const items = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('First.'), textPart('Second.')], ts: 2 }),
    makeMessage({ id: 'u2', role: 'user', parts: [textPart('again')], ts: 3 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('Partial')], ts: 4 }),
  ], true);
  const texts = items.filter((i) => i.kind === 'text');
  expect(texts.map((t) => (t.kind === 'text' ? t.answer ?? null : null))).toEqual([
    null, { markdown: 'First.\n\nSecond.', promptId: 'u1' }, null,
  ]);
});
