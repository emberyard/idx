import { expect, it } from 'vitest';
import { makeMessage, textPart } from '../test/fixtures';
import { transcriptMarkdown } from './transcriptMarkdown';

it('renders prompts and answers as markdown, without tool noise', () => {
  const md = transcriptMarkdown('Add farewell', [
    makeMessage({ id: 'u1', role: 'user', parts: [textPart('add farewell'), { type: 'image', path: '/s.png' }], ts: 1 }),
    makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'tool_use', id: 't', name: 'Edit', input: {} }], ts: 2 }),
    makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('Added `farewell`.')], ts: 3 }),
  ]);
  expect(md).toBe('# Add farewell\n\n## You\n\nadd farewell\n\n![screenshot](/s.png)\n\n## Claude\n\nAdded `farewell`.\n');
});

const turn = [
  makeMessage({ id: 'u1', role: 'user', parts: [textPart('first ask')], ts: 1 }),
  makeMessage({ id: 'a1', role: 'assistant', parts: [{ type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'ls' } }], ts: 2 }),
  makeMessage({ id: 'r1', role: 'user', parts: [{ type: 'tool_result', id: 't1', output: 'a.txt\nb.txt', isError: false }], ts: 3 }),
  makeMessage({ id: 'a2', role: 'assistant', parts: [textPart('Two files.')], ts: 4 }),
  makeMessage({ id: 'u2', role: 'user', parts: [textPart('second ask')], ts: 5 }),
  makeMessage({ id: 'a3', role: 'assistant', parts: [textPart('Done.')], ts: 6 }),
];

it('ticket 304: tool work is included only when asked, in its place, with long output cut', () => {
  expect(transcriptMarkdown('T', turn)).not.toContain('Bash');
  const md = transcriptMarkdown('T', turn, 'Claude', { tools: true });
  expect(md).toContain('**Bash**');
  expect(md).toContain('"command": "ls"');
  expect(md).toContain('a.txt\nb.txt');
  expect(md.indexOf('first ask')).toBeLessThan(md.indexOf('**Bash**'));
  expect(md.indexOf('**Bash**')).toBeLessThan(md.indexOf('Two files.'));
  const long = transcriptMarkdown('T', [
    makeMessage({ id: 'u', role: 'user', parts: [textPart('go')], ts: 1 }),
    makeMessage({ id: 'a', role: 'assistant', parts: [{ type: 'tool_use', id: 't', name: 'Read', input: {} }], ts: 2 }),
    makeMessage({ id: 'r', role: 'user', parts: [{ type: 'tool_result', id: 't', output: 'x'.repeat(5000), isError: false }], ts: 3 }),
  ], 'Claude', { tools: true });
  expect(long).toContain('… (3,000 more characters)');
});

it('ticket 304: last N turns keep the newest prompts and what followed', () => {
  const md = transcriptMarkdown('T', turn, 'Claude', { lastTurns: 1 });
  expect(md).toBe('# T\n\n## You\n\nsecond ask\n\n## Claude\n\nDone.\n');
  expect(transcriptMarkdown('T', turn, 'Claude', { lastTurns: 5 })).toContain('first ask');
});
