import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PHONE_CHAT_V2, PHONE_REMOTE } from '@idx/protocol/config';
import { PHONE_WEB } from '@idx/protocol/config-phone-web';
import type { Message } from '@idx/protocol/schemas';
import { FailedOutput, MessageView, resultsOf } from './parts/Message';
import { RpcNote } from './parts/RpcNote';
import { blocksOf, RichText } from './parts/rich';
import { questionsOf, requestDetail, stepTitle } from './steps';

const A = PHONE_REMOTE.app;
const message = (over: Partial<Message>): Message => ({ id: 'm', sessionId: 's1', role: 'assistant', ts: 1, parts: [], ...over } as Message);

afterEach(() => { cleanup(); });

describe('every visible block', () => {
  it('renders text, files, worked, notices, tasks and a fold that stays open when a step failed', () => {
    const results = resultsOf([message({
      id: 'tools', role: 'tool',
      parts: [{ type: 'tool_result', id: 'bad', output: 'boom\nline', isError: true }, { type: 'tool_result', id: 'ok', output: 'fine', isError: false }],
    })]);
    render(<MessageView m={message({
      parts: [
        { type: 'text', text: 'The suite finished.' },
        { type: 'text', text: '   ' },
        { type: 'files_changed', files: [{ path: 'a.ts', add: 1, del: 0 }, { path: 'b.ts', add: 0, del: 2 }] },
        { type: 'worked', durationMs: 4_000, toolCount: 2 },
        { type: 'notice', kind: 'info', tone: 'error', title: 'Build failed' },
        { type: 'notice', kind: 'info', tone: 'warning', title: 'Picture left out' },
        { type: 'task', taskId: 't1', taskType: 'worker', description: 'Check the invoice', status: 'completed', background: false, startedAt: 1 },
        { type: 'task', taskId: 't2', taskType: 'fallback-type', description: '', status: 'completed', background: false, startedAt: 1 },
        { type: 'tool_use', id: 'bad', name: 'Bash', input: { command: 'pnpm test' } },
        { type: 'tool_use', id: 'ok', name: 'Read', input: { file_path: 'src/app.ts' } },
      ],
    })} results={results} />);
    const body = document.body;
    expect(body.textContent).toContain('The suite finished.');
    expect(body.textContent).toContain(A.changedFiles(2));
    expect(body.textContent).toContain(A.worked(4, 2));
    expect(screen.getByText('Build failed').getAttribute('data-variant')).toBe('error');
    expect(screen.getByText('Picture left out').getAttribute('data-variant')).toBe('info');
    expect(body.textContent).toContain('Check the invoice');
    expect(body.textContent).not.toContain('fallback-type');
    const fold = screen.getByTestId('work-fold');
    expect(fold).toHaveAttribute('open');
    expect(fold.querySelector('summary')?.textContent).toBe(PHONE_WEB.copy.work(4));
    expect(screen.getByTestId('failed-output').textContent).toContain('boom');
  });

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

  it('an empty failure shows nothing, and Show all then Copy uses the whole output', () => {
    const empty = render(<FailedOutput output={' \n '} />);
    expect(empty.container.textContent).toBe('');
    empty.unmount();
    const lines = Array.from({ length: PHONE_WEB.failedTailLines + 3 }, (_, i) => `row ${i}`);
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText } });
    render(<FailedOutput output={`${lines.join('\n')}\n`} />);
    const pre = document.querySelector('pre')!;
    expect(pre.textContent).toBe(lines.slice(-PHONE_WEB.failedTailLines).join('\n'));
    expect(pre.textContent).not.toContain('row 0');
    fireEvent.click(screen.getByTestId('output-all'));
    expect(pre.textContent).toContain('row 0');
    expect(pre.textContent).toContain(`row ${lines.length - 1}`);
    fireEvent.click(screen.getByTestId('output-all'));
    expect(pre.textContent).not.toContain('row 0');
    fireEvent.click(screen.getByTestId('output-copy'));
    expect(writeText).toHaveBeenCalledWith(`${lines.join('\n')}\n`);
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
  it('shows the friendly sentence and the raw words only when they differ', () => {
    const { rerender } = render(<RpcNote raw="forbidden by the Mac" />);
    expect(screen.getByRole('alert').textContent).toContain(PHONE_CHAT_V2.errorRules[0]!.text);
    expect(screen.getByTestId('chat-error-raw').textContent).toBe('forbidden by the Mac');
    rerender(<RpcNote raw={PHONE_CHAT_V2.copy.errorGeneric} />);
    expect(screen.queryByTestId('chat-error-raw')).toBeNull();
    expect(screen.getByRole('alert').textContent).toContain(PHONE_CHAT_V2.copy.errorGeneric);
  });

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
