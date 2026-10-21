import type { Part } from '../host/rpc';
import { expect, it } from 'vitest';
import { makeMessage, textPart } from '../test/fixtures';
import { buildTimeline, latestContext } from './timeline';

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

it('reuses the item objects of turns whose messages did not change (rows can skip re-rendering)', () => {
  const m = [
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('one')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [tool('t1')], ts: 2 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('first answer')], ts: 3 }),
    makeMessage({ id: 'u2', role: 'user', parts: [textPart('two')], ts: 4 }),
    makeMessage({ id: 'a3', role: 'assistant', parts: [textPart('Part')], ts: 5 }),
  ];
  const before = buildTimeline(m, true);
  const streamed = [...m.slice(0, 4), { ...m[4]!, parts: [textPart('Partial answer')] }];
  const after = buildTimeline(streamed, true);
  expect(after.slice(0, 4)).toEqual(before.slice(0, 4));
  for (let i = 0; i < 4; i++) expect(after[i]).toBe(before[i]);
  expect(after.at(-1)).not.toBe(before.at(-1));
  expect(after.at(-1)).toMatchObject({ kind: 'text', text: 'Partial answer', streaming: true });
});

it('rebuilds the last turn when the session stops working (live → settled)', () => {
  const m = [
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('done')], ts: 2 }),
  ];
  const live = buildTimeline(m, true);
  const settled = buildTimeline(m, false);
  expect(settled[0]).toBe(live[0]);
  expect(settled.map((i) => i.kind)).toEqual(['user', 'text']);
  expect(settled[1]).toMatchObject({ streaming: false });
});

it('marks the last prose of a finished turn as the answer (with its prompt); a live turn has none', () => {
  const m = [
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('q')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('first'), tool('t1')], ts: 2 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('Part one.'), textPart('Part two.')], ts: 3 }),
  ];
  const done = buildTimeline(m, false).filter((i) => i.kind === 'text');
  expect(done.map((i) => (i.kind === 'text' ? i.answer : null))).toEqual([undefined, { markdown: 'Part one.\n\nPart two.', promptId: 'u1' }]);
  expect(buildTimeline(m, true).some((i) => i.kind === 'text' && i.answer)).toBe(false);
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

it('ticket 80: the context meter skips a reading without usable numbers and shows the previous one', () => {
  const good: Part = { type: 'context', usedTokens: 1000, maxTokens: 2000, percentage: 50 };
  const bad = { type: 'context', usedTokens: Number.NaN, maxTokens: 2000, percentage: Number.NaN } as Part;
  const messages = [
    makeMessage({ id: 'c1', role: 'system', parts: [good], ts: 1 }),
    makeMessage({ id: 'c2', role: 'system', parts: [bad], ts: 2 }),
  ];
  expect(latestContext(messages)).toEqual(good);
});

it("ticket 380: files Claude sent come under the turn's last text, not above it; with no text they stay under the work row", () => {
  const send: Part = { type: 'tool_use', id: 's1', name: 'SendUserFile', input: { files: ['a.png'] } };
  const done: Part = { type: 'tool_result', id: 's1', output: '1 file delivered', isError: false };
  const withText = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('show me')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [send], ts: 2 }),
    makeMessage({ id: 'r1', role: 'user', parts: [done], ts: 3 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('Sent it.')], ts: 4 }),
  ], false);
  const work = withText.find((i) => i.kind === 'work');
  const text = withText.find((i) => i.kind === 'text');
  expect(work?.kind === 'work' && work.sentBelow).toBe(true);
  expect(text?.kind === 'text' && text.sent?.map((c) => c.id)).toEqual(['s1']);
  const noText = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('show me')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [send], ts: 2 }),
    makeMessage({ id: 'r1', role: 'user', parts: [done], ts: 3 }),
  ], false);
  const w2 = noText.find((i) => i.kind === 'work');
  expect(w2?.kind === 'work' && w2.sentBelow).toBeUndefined();
});
