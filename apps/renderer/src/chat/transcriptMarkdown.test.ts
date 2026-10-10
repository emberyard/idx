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
