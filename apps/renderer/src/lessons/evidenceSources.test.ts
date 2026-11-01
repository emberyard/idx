import { LESSONS } from '#config';
import { describe, expect, it } from 'vitest';
import { makeMessage } from '../test/fixtures';
import { collectEvidence, evidenceKey } from './evidenceSources';

/** IDX-522: what the evidence picker offers from a chat. Fixtures only. */
const chat = [
  makeMessage({ id: 'u1', role: 'user', ts: 1, parts: [{ type: 'text', text: 'the   build\nfails' }] }),
  makeMessage({ id: 'a1', role: 'assistant', ts: 2, parts: [
    { type: 'text', text: 'Editing the config' },
    { type: 'tool_use', id: 't1', name: 'Edit', input: { file_path: '/p/src/build.ts' } },
    { type: 'tool_use', id: 't2', name: 'Read', input: { file_path: '/p/src/build.ts' } },
    { type: 'tool_use', id: 't3', name: 'Bash', input: { command: 'pnpm   test' } },
    { type: 'tool_result', id: 't3', output: 'ok 12 passed', isError: false },
    { type: 'tool_use', id: 't4', name: 'WebSearch', input: { command: 'not a shell command' } },
  ] }),
  makeMessage({ id: 's1', role: 'user', ts: 3, parts: [{ type: 'shell', command: 'git status', cwd: '/p', status: 'done', output: 'clean', exitCode: 1, startedAt: 3, context: 'sent' } as never] }),
  makeMessage({ id: 'q1', role: 'user', ts: 4, queued: true, parts: [{ type: 'text', text: 'not delivered yet' }] }),
  makeMessage({ id: 'x1', role: 'assistant', ts: 5, parts: [{ type: 'thinking', text: 'private' }] }),
];

describe('collectEvidence', () => {
  const opts = collectEvidence(chat, 'sess');
  it('lists messages, files a tool touched (once) and shell commands, newest first, and skips queued, thinking and non-shell tools', () => {
    expect(opts.map((o) => `${o.group}:${o.evidence.messageId}`)).toEqual(['command:s1', 'message:a1', 'file:a1', 'command:a1', 'message:u1']);
  });
  it('every option keeps the chat, the step and the time, so it can link back', () => {
    for (const o of opts) expect(o.evidence).toMatchObject({ sessionId: 'sess', at: expect.any(Number) });
    expect(opts.find((o) => o.group === 'file')!.evidence).toMatchObject({ kind: 'file', label: 'build.ts', ref: '/p/src/build.ts', messageId: 'a1' });
    expect(opts.find((o) => o.group === 'message' && o.evidence.messageId === 'u1')!.evidence).toMatchObject({ kind: 'message', ref: 'u1', label: 'You: the build fails' });
  });
  it('a command shows its output as a quote; a failed shell run says so', () => {
    expect(opts.find((o) => o.label === 'pnpm test')).toMatchObject({ detail: 'ok 12 passed', evidence: { kind: 'command', ref: 'pnpm   test' } });
    expect(opts.find((o) => o.label === 'git status')!.evidence.label).toBe('Failed: git status');
  });
  it('keys tell the same source apart from another, and stay within the limits', () => {
    expect(new Set(opts.map((o) => o.key)).size).toBe(opts.length);
    expect(evidenceKey(opts[0]!.evidence)).toBe(opts[0]!.key);
    const long = makeMessage({ id: 'l', role: 'assistant', parts: [{ type: 'text', text: 'w'.repeat(5_000) }] });
    expect(collectEvidence([long], 's')[0]!.evidence.label.length).toBeLessThanOrEqual(LESSONS.limits.evidenceLabel);
    const many = Array.from({ length: LESSONS.picker.maxOptions + 20 }, (_, i) => makeMessage({ id: `m${i}`, role: 'user', parts: [{ type: 'text', text: `t${i}` }] }));
    expect(collectEvidence(many, 's')).toHaveLength(LESSONS.picker.maxOptions);
  });
});
