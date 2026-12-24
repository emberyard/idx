import type { Part } from '../host/rpc';
import { describe, expect, it } from 'vitest';
import { makeMessage, textPart } from '../test/fixtures';
import { buildTimeline, latestContext, type TimelineItem } from './timeline';

const tool = (id: string): Part => ({ type: 'tool_use', id, name: 'Bash', input: { command: 'ls' } });
const result = (id: string): Part => ({ type: 'tool_result', id, output: 'a.txt', isError: false });

it('folds tool calls and thinking into work rows; a sentence between them stays in the flow (IDX-661)', () => {
  const items = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('add farewell'), { type: 'image', path: '/s.png' }], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'thinking', text: 'hmm' }, textPart('Looking.'), tool('t1')], ts: 2 }),
    makeMessage({ id: 'r1', role: 'user', parts: [result('t1')], ts: 3 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('Done.'), { type: 'worked', durationMs: 192_000, toolCount: 1 }, { type: 'files_changed', files: [{ path: 'greet.js', add: 4, del: 0 }] }], ts: 4 }),
  ], false);
  expect(items.map((i) => i.kind)).toEqual(['user', 'work', 'text', 'work', 'text', 'files']);
  const user = items[0]!;
  expect(user.kind === 'user' && user.images).toEqual(['/s.png']);
  const [thought, say, work, done] = items.slice(1);
  if (thought?.kind !== 'work' || work?.kind !== 'work') throw new Error('expected work');
  expect(thought.entries.map((e) => e.kind)).toEqual(['thinking']);
  expect(say).toMatchObject({ kind: 'text', text: 'Looking.', interim: true });
  expect(work.entries.map((e) => e.kind)).toEqual(['tool']);
  expect(work.runStartedAt).toBe(2);
  const call = work.entries[0]!;
  expect(call.kind === 'tool' && call.call.output).toBe('a.txt');
  expect(done).toMatchObject({ kind: 'text', text: 'Done.', answer: { markdown: 'Done.' } });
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

it('replacing the streaming message keeps the closed turn the same objects', () => {
  const u1 = makeMessage({ id: 'u1', role: 'user', parts: [textPart('one')], ts: 1 });
  const a1 = makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('done'), { type: 'worked', durationMs: 10, toolCount: 0 }], ts: 2 });
  const u2 = makeMessage({ id: 'u2', role: 'user', parts: [textPart('two')], ts: 3 });
  const a2 = makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('partial')], ts: 4 });
  const first = buildTimeline([u1, a1, u2, a2], true);
  const second = buildTimeline([u1, a1, u2, makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('partial more')], ts: 4 })], true);
  expect(second[0]).toBe(first[0]);
  expect(second[1]).toBe(first[1]);
  expect(second.map((i) => i.kind)).toEqual(first.map((i) => i.kind));
});

it('IDX-1143: a background sub-agent updated inside a finished turn shows its new state, not the cached one', () => {
  const agentCall: Part = { type: 'tool_use', id: 'toolu_x', name: 'Agent', input: { subagent_type: 'explorer', description: 'Look', run_in_background: true } };
  const task = (status: 'running' | 'completed', summary: string): Part => ({ type: 'task', taskId: 'x', toolUseId: 'toolu_x', taskType: 'local_agent', description: 'Look', status, background: true, startedAt: 2, summary } as Part);
  const u1 = makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 });
  const a1 = makeMessage({ id: 'a1', role: 'assistant', parts: [agentCall], ts: 2 });
  const r1 = makeMessage({ id: 'r1', role: 'tool', parts: [{ type: 'tool_result', id: 'toolu_x', output: 'Async agent launched successfully. agentId: x', isError: false }], ts: 2 });
  const t1 = makeMessage({ id: 'task:x', role: 'system', parts: [task('running', 'step 1')], ts: 2 });
  const a2 = makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('started')], ts: 3 });
  const end = makeMessage({ id: 'turn:1', role: 'system', parts: [{ type: 'worked', durationMs: 10, toolCount: 1 }], ts: 4 });
  const note = makeMessage({ id: 'n1', role: 'system', parts: [{ type: 'notice', kind: 'info', title: 'later' }], ts: 5 });
  const agentOf = (items: TimelineItem[]) => items.find((i): i is Extract<TimelineItem, { kind: 'agent' }> => i.kind === 'agent');
  expect(agentOf(buildTimeline([u1, a1, r1, t1, a2, end, note], false))?.task?.status).toBe('running');
  const t2 = makeMessage({ id: 'task:x', role: 'system', parts: [task('completed', 'done: nothing to fix')], ts: 2 });
  const after = agentOf(buildTimeline([u1, a1, r1, t2, a2, end, note], false));
  expect(after?.task?.status).toBe('completed');
  expect(after?.task?.summary).toBe('done: nothing to fix');
});

it('reuses the item objects of replies whose messages did not change (rows can skip re-rendering)', () => {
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

it('rebuilds the last reply when the session stops working (live → settled)', () => {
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
  // IDX-661: "first" is what the agent said before its step: in the flow, never part of the answer.
  expect(done.map((i) => (i.kind === 'text' ? i.answer : null))).toEqual([undefined, undefined, { markdown: 'Part one.\n\nPart two.', promptId: 'u1', steps: expect.any(Array) }]); // ticket 1949: the turn's steps ride on the answer
  expect(done[0]).toMatchObject({ text: 'first', interim: true });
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
  const base = [
    makeMessage({ id: 'c1', role: 'system', parts: [good], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('done')], ts: 2 }),
  ];
  const first = latestContext(base);
  (good as { usedTokens: number }).usedTokens = Number.NaN;
  const tail = makeMessage({ id: 'stream', role: 'assistant', parts: [textPart('still')], ts: 3 });
  expect(latestContext([...base.slice(0, -1), tail])).toBe(first);
});

it("ticket 380: files Claude sent come under the reply's last text, not above it; with no text they stay under the work row", () => {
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

// IDX-661: Rahul's 27 Oct GPU hunt: the agent's sentences between its steps were hidden inside one "Working · 48 steps" fold.
describe('IDX-661: the agent\'s words between steps stay in the flow', () => {
  const say = (t: string) => textPart(t);
  const story = (live: boolean, finished = true) => [
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('find a 48 GB GPU')], ts: 0 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [say('Checking AWS first.'), tool('t1'), tool('t2')], ts: 1_000 }),
    makeMessage({ id: 'r1', role: 'tool', parts: [result('t1'), result('t2')], ts: 61_000 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [{ type: 'thinking', text: 'no L40S' }, say('AWS has no 48 GB card free, so I\'ll look at Daytona.'), tool('t3')], ts: 62_000 }),
    makeMessage({ id: 'r2', role: 'tool', parts: [result('t3')], ts: 182_000 }),
    ...(finished ? [
      makeMessage({ id: 'a3', role: 'assistant', parts: [say('Done: the RTX 5090 is up.')], ts: 190_000 }),
      makeMessage({ id: 'turn:1', role: 'system', parts: [{ type: 'worked', durationMs: 200_000, toolCount: 3 }, { type: 'files_changed', files: [{ path: 'a', add: 1, del: 0 }] }], ts: 200_000 }),
    ] : []),
  ].filter(() => live || finished);

  it('reads say → steps → say → steps → answer, each row timing its own run', () => {
    const items = buildTimeline(story(false), false);
    expect(items.map((i) => `${i.kind}${i.kind === 'text' && i.interim ? ':say' : ''}`)).toEqual(['user', 'text:say', 'work', 'text:say', 'work', 'text', 'files']);
    const works = items.filter((i): i is Extract<TimelineItem, { kind: 'work' }> => i.kind === 'work');
    expect(works.map((w) => w.entries.map((e) => e.kind).join(','))).toEqual(['tool,tool,thinking', 'tool']);
    // run 1 started at the first sentence and ran until the agent spoke again; the last run ends with the turn.
    expect(works.map((w) => [w.runStartedAt, w.durationMs])).toEqual([[1_000, 61_000], [62_000, 138_000]]);
    // the CLI's file count is the card's (the rows each count their own edits)
    expect(works.every((w) => w.fileCount === undefined)).toBe(true);
    const answer = items.find((i) => i.kind === 'text' && i.answer);
    expect(answer?.kind === 'text' && answer.answer).toMatchObject({ markdown: 'Done: the RTX 5090 is up.' });
    expect(answer?.kind === 'text' && answer.answer?.timeShown).toBeUndefined();
  });

  it('while live: the sentences show at once, only the newest run is live, the timer is the run\'s own', () => {
    const items = buildTimeline(story(true, false), true);
    expect(items.filter((i) => i.kind === 'text').map((i) => (i.kind === 'text' ? [i.text, i.interim === true, i.streaming] : null))).toEqual([
      ['Checking AWS first.', true, false], ['AWS has no 48 GB card free, so I\'ll look at Daytona.', true, false],
    ]);
    const works = items.filter((i): i is Extract<TimelineItem, { kind: 'work' }> => i.kind === 'work');
    expect(works.map((w) => w.live)).toEqual([false, true]);
    expect(works.at(-1)).toMatchObject({ startedAt: 0, runStartedAt: 62_000, durationMs: null });
  });

  it('a sentence being written keeps its row id when the next step arrives (no remount, no jump)', () => {
    const head = [
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 0 }),
      makeMessage({ id: 'a1', role: 'assistant', parts: [tool('t1')], ts: 1 }),
      makeMessage({ id: 'r1', role: 'tool', parts: [result('t1')], ts: 2 }),
    ];
    const writing = buildTimeline([...head, makeMessage({ id: 'a2', role: 'assistant', parts: [say('Found it, fixing')], ts: 3 })], true);
    const moved = buildTimeline([...head, makeMessage({ id: 'a2', role: 'assistant', parts: [say('Found it, fixing'), tool('t2')], ts: 3 })], true);
    const a = writing.find((i) => i.kind === 'text');
    const b = moved.find((i) => i.kind === 'text');
    expect(a).toMatchObject({ streaming: true });
    expect(b).toMatchObject({ streaming: false, interim: true });
    expect(b?.id).toBe(a?.id);
  });

  it('a step still running when the agent speaks stays live (ACP: the result lands after the sentence)', () => {
    const items = buildTimeline([
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 0 }),
      makeMessage({ id: 'a1', role: 'assistant', parts: [tool('t1'), say('Reading the README while it runs.')], ts: 1 }),
      makeMessage({ id: 'r1', role: 'tool', parts: [result('t1')], ts: 5 }),
    ], true);
    expect(items.map((i) => i.kind)).toEqual(['user', 'work', 'text']);
    expect(items[1]).toMatchObject({ kind: 'work', live: true });
    const w = items[1]!;
    expect(w.kind === 'work' && w.entries[0]?.kind === 'tool' && w.entries[0].call.output).toBe('a.txt');
  });

  it('one run of steps with words around it keeps the reply\'s time and file count (nothing changes for a plain turn)', () => {
    const items = buildTimeline([
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 0 }),
      makeMessage({ id: 'a1', role: 'assistant', parts: [say('Running the tests.'), tool('t1'), tool('t2')], ts: 1 }),
      makeMessage({ id: 'r1', role: 'tool', parts: [result('t1'), result('t2')], ts: 2 }),
      makeMessage({ id: 'a2', role: 'assistant', parts: [say('All green.')], ts: 3 }),
      makeMessage({ id: 'turn:1', role: 'system', parts: [{ type: 'worked', durationMs: 9_000, toolCount: 2 }, { type: 'files_changed', files: [{ path: 'a', add: 1, del: 0 }, { path: 'b', add: 1, del: 0 }] }], ts: 4 }),
    ], false);
    expect(items.map((i) => i.kind)).toEqual(['user', 'text', 'work', 'text', 'files']);
    expect(items[2]).toMatchObject({ durationMs: 9_000, fileCount: 2 });
    expect((items[2] as { runStartedAt?: number }).runStartedAt).toBeUndefined();
    expect(items[3]).toMatchObject({ answer: { markdown: 'All green.', timeShown: true } });
  });
});

it('ticket 823: only the first agent row of a reply is the lead; a reply with no prompt says it went on by itself', () => {
  const items = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('Looking.'), tool('t1')], ts: 2 }),
    makeMessage({ id: 'r1', role: 'user', parts: [result('t1')], ts: 3 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('Done.')], ts: 4 }),
    makeMessage({ id: 'w1', role: 'system', parts: [{ type: 'worked', durationMs: 1000, toolCount: 1 }], ts: 4 }),
    makeMessage({ id: 'a3', role: 'assistant', parts: [textPart('A timer fired.')], ts: 5 }),
  ], false);
  const leads = items.flatMap((i, n) => ((i.kind === 'work' || i.kind === 'text') && i.lead ? [{ n, self: i.lead.self === true }] : []));
  expect(leads).toHaveLength(2);
  expect(leads[0]).toEqual({ n: 1, self: false });
  expect(leads[1]!.self).toBe(true);
});

it('ticket 823: a prompt typed on the phone carries its origin', () => {
  const items = buildTimeline([makeMessage({ id: 'u1', role: 'user', parts: [{ type: 'text', text: 'hi', via: 'phone' }], ts: 1 })], false);
  expect(items[0]).toMatchObject({ kind: 'user', via: 'phone' });
});

it('IDX-999: Not sent is only for a warning on a picture', () => {
  const picture = { type: 'image' as const, path: '/tmp/pic.png' };
  const warned = buildTimeline([makeMessage({ id: 'u1', role: 'user', parts: [textPart('look'), picture, { type: 'notice', kind: 'info', tone: 'warning', title: 'left out' }], ts: 1 })], false);
  expect(warned[0]).toMatchObject({ kind: 'user', held: true, note: 'left out', noteTone: 'warning' });
  const plain = buildTimeline([makeMessage({ id: 'u2', role: 'user', parts: [textPart('look'), picture, { type: 'notice', kind: 'info', title: 'saved' }], ts: 1 })], false);
  expect(plain[0]).toMatchObject({ kind: 'user', note: 'saved' });
  expect(plain[0]).not.toHaveProperty('held');
});

describe('IDX-941: Run without asking lines', () => {
  const risky = (id: string, ts: number) => makeMessage({ id, role: 'system', ts, parts: [{ type: 'notice', kind: 'info', tone: 'warning', title: 'Ran in Run without asking: Publish or deploy', bypassRan: { kinds: ['publish'] }, approval: { command: 'npm publish', level: 'serious', reason: 'Publishes a package' } }] });
  const routine = (id: string, ts: number) => makeMessage({ id, role: 'system', ts, parts: [{ type: 'notice', kind: 'info', title: 'Allowed by Run without asking', approval: { command: "python3 -c '", level: 'caution', reason: 'Runs a program: python3 -c', ruleId: 'bash.script' } }] });
  const notices = (items: TimelineItem[]) => items.filter((i): i is Extract<TimelineItem, { kind: 'notice' }> => i.kind === 'notice');

  it('older routine "Allowed by Run without asking" lines are not shown', () => {
    const items = buildTimeline([makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }), routine('b1', 2), routine('b2', 3), routine('b3', 4)], true);
    expect(notices(items)).toEqual([]);
  });

  it('identical risky lines fold into one with a count, even with steps between', () => {
    const items = buildTimeline([
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }),
      risky('b1', 2), makeMessage({ id: 'a1', role: 'assistant', parts: [tool('t1')], ts: 3 }), risky('b2', 4), routine('b3', 5), risky('b4', 6),
    ], true);
    const n = notices(items);
    expect(n).toHaveLength(1);
    expect(n[0]!.repeat).toBe(3);
  });
});

it('IDX-1043: the same message array builds once', () => {
  const messages = Array.from({ length: 80 }, (_, i) => makeMessage({ id: `m${i}`, role: i % 2 ? 'assistant' : 'user', parts: [textPart(`line ${i}`)], ts: i + 1 }));
  const first = buildTimeline(messages, false);
  const t0 = performance.now();
  const second = buildTimeline(messages, false);
  const againMs = performance.now() - t0;
  expect(second).toBe(first);
  expect(againMs).toBeLessThan(5);
});

it('the drafts written before a question stay in the thread while the question waits (live and settled)', () => {
  const ask: Part = { type: 'tool_use', id: 'q1', name: 'AskUserQuestion', input: { questions: [{ question: 'Send both?', header: 'Send', multiSelect: false, options: [] }] } };
  for (const live of [true, false]) {
    const items = buildTimeline([
      makeMessage({ id: 'u1', role: 'user', parts: [textPart('draft them')], ts: 1 }),
      makeMessage({ id: 'a1', role: 'assistant', parts: [textPart('Draft 1: ticket text\n\nDraft 2: email text'), ask], ts: 2 }),
    ], live);
    const say = items.find((i) => i.kind === 'text');
    expect(say, `live=${live}`).toMatchObject({ kind: 'text', text: 'Draft 1: ticket text\n\nDraft 2: email text' });
  }
});

it('ticket 1656: the output so far of a running command stays a live tail; the step is still open until the real result lands', () => {
  const partial = makeMessage({ id: 'tool:t1', role: 'tool', parts: [{ type: 'tool_result', id: 't1', output: '1\n2\n', isError: false, streaming: true }], ts: 3 });
  const live = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [tool('t1')], ts: 2 }),
    partial,
  ], true);
  const row = live.find((i) => i.kind === 'work');
  const entry = row?.kind === 'work' ? row.entries[0] : undefined;
  expect(entry?.kind === 'tool' && { output: entry.call.output, partial: entry.call.partial }).toEqual({ output: null, partial: '1\n2\n' });
  const done = buildTimeline([
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('go')], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [tool('t1')], ts: 2 }),
    makeMessage({ id: 'tool:t1', role: 'tool', parts: [{ type: 'tool_result', id: 't1', output: '1\n2\n3\n', isError: false }], ts: 4 }),
  ], true);
  const row2 = done.find((i) => i.kind === 'work');
  const e2 = row2?.kind === 'work' ? row2.entries[0] : undefined;
  expect(e2?.kind === 'tool' && e2.call.output).toBe('1\n2\n3\n');
});
