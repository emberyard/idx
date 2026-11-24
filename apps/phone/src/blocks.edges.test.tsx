import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { PHONE_REMOTE } from '@idx/protocol/config';
import type { Message } from '@idx/protocol/schemas';
import { MessageView, resultsOf } from './parts/Message';
import { blocksOf, RichText } from './parts/rich';
import { questionsOf, requestDetail, stepTitle } from './steps';

const A = PHONE_REMOTE.app;
const message = (over: Partial<Message>): Message => ({ id: 'm', sessionId: 's1', role: 'assistant', ts: 1, parts: [], ...over } as Message);

afterEach(() => { cleanup(); });

describe('every visible block', () => {
  it('hides thinking, usage, pictures, shell and sync marks instead of printing them', () => {
    render(<MessageView m={message({
      parts: [
        { type: 'text', text: 'Shown.' },
        { type: 'thinking', text: 'hidden-thought' },
        { type: 'image', path: '/tmp/secret-shot.png' },
        { type: 'usage', inputTokens: 1, outputTokens: 1, durationMs: 1, costUsd: null, totalCostUsd: null, totalTokens: 2 },
        { type: 'context', usedTokens: 1, maxTokens: 2, percentage: 50 },
        { type: 'synced', source: 'terminal', count: 3 },
        { type: 'shell', command: 'rm -rf secret', cwd: '/', status: 'done', output: '', context: 'sent', startedAt: 1 },
      ] as Message['parts'],
    })} results={new Map()} />);
    const text = document.body.textContent ?? '';
    expect(text).toContain('Shown.');
    expect(text).not.toContain('hidden-thought');
    expect(text).not.toContain('secret-shot');
    expect(text).not.toContain('rm -rf secret');
    expect(text).not.toContain('synced');
  });

  it('drops tool rows, shows a system notice and a queued person message, and skips an image-only message', () => {
    const { rerender } = render(<MessageView m={message({ role: 'tool', parts: [{ type: 'tool_result', id: 't', output: 'x', isError: false }] })} results={new Map()} />);
    expect(screen.queryByTestId('msg-agent')).toBeNull();
    expect(screen.queryByTestId('msg-user')).toBeNull();
    rerender(<MessageView m={message({ role: 'system', parts: [{ type: 'notice', kind: 'stopped', title: 'You stopped the turn' }] })} results={new Map()} />);
    expect(screen.getByTestId('msg-agent').textContent).toContain('You stopped the turn');
    rerender(<MessageView m={message({ role: 'user', queued: true, parts: [{ type: 'text', text: 'Also the tax line' }] })} results={new Map()} />);
    expect(screen.getByTestId('msg-user').textContent).toContain(A.queued);
    expect(screen.getByTestId('msg-user').textContent).toContain('Also the tax line');
    rerender(<MessageView m={message({ role: 'user', parts: [{ type: 'image', path: '/tmp/only.png' }] })} results={new Map()} />);
    expect(screen.queryByTestId('msg-user')).toBeNull();
  });
});

describe('tool results and failed output', () => {
  it('the later result for an id wins, and a picture on the result is not its own entry', () => {
    const map = resultsOf([
      message({ id: 'a', parts: [{ type: 'tool_result', id: 't', output: 'first', isError: false, images: [{ path: '/tmp/a.png', mime: 'image/png' }] }] }),
      message({ id: 'b', parts: [{ type: 'tool_result', id: 't', output: 'second', isError: true }] }),
    ]);
    expect(map.size).toBe(1);
    expect(map.get('t')).toEqual({ isError: true, output: 'second' });
  });

});

describe('markdown the phone has not locked yet', () => {
  it('renders a rule, a capped heading, tasks, a tilde fence, a false table and an ordered list without running HTML', () => {
    const src = ['---', '', '#### Deep title', '', '- [x] Done item', '- [ ] Open item', '', '~~~js', 'const n = 1', '~~~', '', '| A | B |', '', '1. one', '2. two', '', '<script>alert(1)</script>'].join('\n');
    expect(blocksOf(src).map((b) => b.kind)).toEqual(['hr', 'h', 'list', 'code', 'p', 'list', 'p']);
    const heading = blocksOf(src).find((b) => b.kind === 'h');
    expect(heading && heading.kind === 'h' ? heading.level : 0).toBe(3);
    render(<RichText text={src} />);
    expect(document.querySelector('hr')).toBeTruthy();
    expect(document.querySelector('h4')).toBeNull();
    expect(screen.getByRole('heading', { name: 'Deep title' }).tagName).toBe('H3');
    expect(screen.queryByText(/####/)).toBeNull();
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes[0]).toBeChecked();
    expect(boxes[1]).not.toBeChecked();
    expect(boxes[0]).toBeDisabled();
    expect(screen.getByTestId('code-lang').textContent).toBe('js');
    expect(screen.queryByTestId('md-table')).toBeNull();
    expect(document.querySelector('ol')?.textContent).toContain('one');
    expect(document.querySelector('script')).toBeNull();
    expect(document.body.textContent).toContain('alert(1)');
  });
});

describe('a failed call and a request\'s words', () => {
  it('request detail skips blanks and non-strings, and questions drop broken entries', () => {
    expect(requestDetail(null)).toBeUndefined();
    expect(requestDetail(3)).toBeUndefined();
    expect(requestDetail({ command: '   ' })).toBeUndefined();
    expect(requestDetail({ command: 3, file_path: 'a.ts' })).toBe('a.ts');
    expect(requestDetail({ query: 'find me' })).toBe('find me');
    expect(questionsOf({
      questions: [
        null,
        { header: 'Pick', options: [] },
        { question: 'Which?', header: 4, multiSelect: 'true', options: [{ label: 'A' }, { label: 2 }, null] },
      ],
    })).toEqual([{ question: 'Which?', multiSelect: false, options: [{ label: 'A' }] }]);
  });

  it('long commands are cut, and an unknown tool keeps its file name', () => {
    const long = `echo ${'x'.repeat(90)}`;
    expect(stepTitle('Bash', { command: long })).toBe(`Ran ${long.split('\n')[0]!.slice(0, 79)}…`);
    expect(stepTitle('Grep', { pattern: 'token' })).toBe('Searched for token');
    expect(stepTitle('WebSearch', { query: 'idx phone' })).toBe('Searched the web for idx phone');
    expect(stepTitle('Read', {})).toBe(A.steps.Read);
    expect(stepTitle('mcp__x', { file_path: '/repo/src/app.ts' })).toBe('mcp__x app.ts');
  });
});
